"""Validate exposure intervals, roster lineage and every 2 m visit, including holds."""

import argparse
import os
from dataclasses import replace
from pathlib import Path

from admission_summary import table
from campaign import SESSIONS
from compare_safety import motion_counts, read_motion, safety_status
from native_visits import inspect_steps
from observations import check, lines, number, unique
from traces import Step
from visit_rate import MODES, full_rate


def history(clip, rows):
    """Read one decision. Never discard a missed, blocked or unfinished visit."""
    visit = replace(clip.visit, frames=tuple(full_rate(clip.visit)))
    seen = []
    for row in rows:
        kind, tag, src = row[0], row[2], row[4]
        check(tag[:5] == clip.visit_id and src == clip.source and row[3] == clip.mode, "order")
        if kind == "M":
            before, state, winner, ms, after = row[5:]
            check(before == clip.before == after, "roster changed")
            check(seen and seen[-1].ms == int(ms), "missing history")
            check(state != "unfinished" or int(ms) == visit.frames[-1].ms, "truncated")
            check(
                (state == "match" and len(winner) == 1 and winner != "-" and winner in before)
                or (
                    state in ("unknown", "ambiguous", "changed", "unfinished", "presentation")
                    and winner == "-"
                ),
                "invalid selection",
            )
            return replace(
                clip,
                visit=visit,
                result=state,
                winner=winner,
                elapsed=int(ms),
                history=tuple(seen),
            )
        i = len(seen)
        check(
            kind == "T"
            and tag == f"{clip.visit_id}_{i:04}"
            and i < len(visit.frames)
            and int(row[5]) == visit.frames[i].ms
            and int(row[6]) >= 0
            and row[7:9] == ["-1", "-1"],
            "missing or off-clock exposure",
        )
        seen.append(Step(int(row[5]), int(row[6]), -1, -1, row[9], row[10], number(row[11])))
    raise ValueError("missing visit result")


def split(path, study, enrollments):
    references, scans = [], []
    for row in lines(path, {"T", "M", "F", "B"}):
        if row[0] in ("F", "B"):
            references.append(row[:-1] if row[0] == "F" else row)
        else:
            check(row[1] == study + "-fhd", "unexpected study")
            if row[2][:5] in enrollments:
                references.append(row[:-1] if row[0] == "T" else row)
            else:
                scans.append(row)
    return references, iter(scans)


def align(control, dense, name):
    clips = read_motion(control, name)
    study = SESSIONS[name][0]
    registrations = [c for c in clips if c.visit.mode == "enroll"]
    visits = [c for c in clips if c.visit.mode == "scan" and c.visit.mm == 2000]
    keys = {c.visit_id for c in registrations}
    before, _ = split(control, study, keys)
    after, scans = split(dense, study, keys)
    check(before == after, "registration or reference changed")
    check(len(keys) == 16 and len({c.visit_id for c in visits}) == 12, "cohort")
    result = [history(c, scans) for c in visits]
    check(next(scans, None) is None, "extra visit")
    return registrations, visits, result


def support(clip):
    counts = inspect_steps((s.detail for s in clip.history), clip.winner != "-")
    valid = []
    for step in clip.history:
        effective, raw = step.detail.split("|raw=")
        if effective in ("flat", "format") or raw in ("flat", "format"):
            valid.clear()
        elif effective == "relief":
            valid.append(step.ms)
    if clip.result in ("match", "unknown", "changed", "ambiguous"):
        # Necessary timing constraints from AttendanceScan. Timing alone
        # cannot prove that individual observations became embeddings.
        end = clip.elapsed
        check(
            end in valid
            and any(
                180 <= end - middle <= 550 and 180 <= middle - first <= 550 and end - first <= 1200
                for middle in valid
                for first in valid
            ),
            "missing spaced measurements",
        )
    span = valid[-1] - valid[0] if valid else ""
    return (*[counts[key] for key in ("flat", "sparse", "format")], len(valid), span)


def shared(a, b):
    old, new = {}, {}
    for clip, values in ((a, old), (b, new)):
        for step in clip.history:
            unique(values, step.ms, (step.faces, step.detail.split("|raw=")[-1]))
    common = old.keys() & new.keys()
    check(common and all(old[ms] == new[ms] for ms in common), "native reading changed")
    return len(common)


def write(control, dense, output):
    totals, rows = [], []
    for name in MODES:
        file = name + ".tsv"
        roster, original, added = align(control / file, dense / file, name)
        for rate, visits in ((10, original), (30, added)):
            result, _ = motion_counts(roster + visits)
            totals.append({"session": name, "fps": rate, **result})
        for a, b in zip(original, added, strict=True):
            row = [name, a.source, a.visit_id, a.query().category, shared(a, b)]
            for clip in (a, b):
                row.extend(
                    [safety_status(clip.query()), clip.elapsed, len(clip.history), *support(clip)]
                )
            rows.append(row)
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    columns = (
        "outcome",
        "ms",
        "frames",
        "flat",
        "sparse",
        "format",
        "after_veto",
        "evidence_span_ms",
    )
    header = ["session", "roster", "visit", "group", "shared"]
    table(output, "visits.csv", header + [f"{c}_{r}" for r in (10, 30) for c in columns], rows)
    table(output, "summary.csv", list(totals[0]), [row.values() for row in totals])


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for item in ("control", "dense", "output"):
        parser.add_argument(item, type=Path)
    args = parser.parse_args()
    write(args.control, args.dense, args.output)
