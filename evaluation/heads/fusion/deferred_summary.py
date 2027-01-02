"""Compare independently captured windows with immediate overlap enrollment."""

import argparse
import os
from collections import Counter, defaultdict
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path

from admission_summary import table
from admission_trace import check, counts, load, plan

TURNS = ("front", "left", "right", "up", "down")
NEGATIVES = ("plane", "absent", "rgb")
VERDICTS = (
    "eligible",
    "duplicate",
    "ambiguous",
    "unfinished",
    "interrupted",
    "presentation",
    "inconsistent",
    "premature",
    "control-passed",
)
MEASURES = (
    "attempts",
    "frames",
    "detected_frames",
    "detected_attempts",
    "completed_capture",
    "eligible_new",
    "duplicate_blocked",
    "wrong_duplicate",
    "duplicate_missed",
    "ambiguous",
    "unfinished",
    "interrupted",
    "presentation",
    "inconsistent",
    "premature",
    "control_passed",
    "dropped",
    "reset",
    "changed_capture",
)


@dataclass(frozen=True)
class Replay:
    key: str
    source: str
    before: str
    outcome: str
    selected: str
    measured: bool
    detected: int
    observations: tuple
    dropped: bool
    reset: bool

    @property
    def role(self):
        return self.source if self.source.startswith("negative-") else self.source.split("-")[0]


def classify(replay, person):
    """A missed duplicate and a mistaken duplicate are different failures."""
    check(replay.outcome in VERDICTS, "unknown outcome")
    check((replay.selected != "-") == (replay.outcome == "duplicate"), "unexpected identity")
    if replay.outcome == "duplicate":
        check(replay.selected in replay.before, "not a member")
        return "duplicate_blocked" if replay.selected == person else "wrong_duplicate"
    if replay.outcome == "eligible":
        return "duplicate_missed" if person in replay.before else "eligible_new"
    return replay.outcome.replace("-", "_")


def validate_schedule(dataset, events):
    roster = plan(dataset)
    expected = {(key, "solo"): "" for key in roster}
    lookup = {(event.key, event.source): event for event in events}
    check(len(lookup) == len(events), "repeated trial")
    registered = {}
    for key, (distance, person) in roster.items():
        check((key, "solo") in lookup, "missing baseline")
        if lookup[key, "solo"].outcome == "eligible":
            registered[key] = distance, person
    for seed, (mm, person) in registered.items():
        for key, (other_mm, other) in roster.items():
            if other == person:
                role = "repeat" if other_mm == mm else "alternate"
            elif other_mm == mm:
                role = "other"
            else:
                continue
            expected[key, role + "-" + seed] = person
    for reverse in (False, True):
        order = "descending" if reverse else "ascending"
        rolling = defaultdict(str)
        for key in sorted(roster, reverse=reverse):
            mm, person = roster[key]
            check((key, order) in lookup, "missing ordered attempt")
            expected[key, order] = rolling[mm]
            if lookup[key, order].outcome == "eligible":
                rolling[mm] += person
    for key, (mm, _) in roster.items():
        labels = "".join(p for d, p in registered.values() if d == mm)
        for mode in NEGATIVES:
            expected[key, "negative-" + mode] = labels
    check(expected == {k: v.before for k, v in lookup.items()}, "schedule mismatch")
    return len(registered)


def read(path):
    events = []
    dataset = terminal = current = pending = None
    detected = 0
    progress = []
    with path.open(encoding="utf-8") as stream:
        for row in stream:
            check(terminal is None and row.endswith("\n"), "incomplete trial")
            c = row.rstrip("\n").split("\t")
            if c[0] == "Z":
                terminal = tuple(map(int, c[1:]))
                continue
            dataset = dataset or c[1]
            check(dataset == c[1] and dataset in {"far-fhd", "laps-fhd"}, "source")
            if c[0] == "T":
                _, _, tag, sensor, source, tick, faces, *_ = c
                key = tag[:5]
                current = current or (key, source, sensor)
                check(pending is None and current == (key, source, sensor), "mixed tracks")
                check(
                    tag == f"{key}_{len(progress):04}"
                    and int(tick) == round(len(progress) * 1000 / 15),
                    "timing",
                )
                check(
                    sensor == (source[9:] if source.startswith("negative-") else "mesh"), "sensor"
                )
                detected += int(int(faces) > 0)
                pending = tag, source
            elif c[0] == "D":
                check(pending == (c[2], c[3]), "unpaired frame")
                observed = counts(c[4])
                last = progress[-1] if progress else (0,) * 5
                check(
                    sum(max(0, b - a) for a, b in zip(last, observed, strict=True)) <= 1,
                    "duplicate sample",
                )
                progress.append(observed)
                pending = None
            elif c[0] == "V":
                _, _, key, source, members, ms, sensor, ready, verdict, selected = c
                check(
                    current == (key, source, sensor) and pending is None and progress,
                    "orphan result",
                )
                check(int(ms) == round((len(progress) - 1) * 1000 / 15), "elapsed time")
                if verdict == "unfinished":
                    check(int(ms) == (5400 if dataset == "far-fhd" else 10200), "short clip")
                check(ready in {"0", "1"}, "invalid stage")
                if ready == "1":
                    check(sensor == "mesh" and progress[-1] == (3,) * 5, "incomplete capture")
                if verdict in {"duplicate", "eligible", "ambiguous"}:
                    check(ready == "1", "premature identity comparison")
                adjacent = list(pairwise(progress))
                dropped = any(any(a > b for a, b in zip(x, y, strict=True)) for x, y in adjacent)
                reset = any(any(x) and not any(y) for x, y in adjacent)
                check(not dropped or verdict == "interrupted", "continued after reset")
                events.append(
                    Replay(
                        key,
                        source,
                        "" if members == "-" else members,
                        verdict,
                        selected,
                        ready == "1",
                        detected,
                        tuple(progress),
                        dropped,
                        reset,
                    )
                )
                current, progress, detected = None, [], 0
            else:
                raise ValueError("unrecognized event")
    check(current is None and terminal is not None and events, "incomplete trial")
    check(terminal == (len(plan(dataset)), validate_schedule(dataset, events)), "invalid summary")
    return dataset, events


def grouped(dataset, events):
    roster = plan(dataset)
    solo = {e.key: e.observations for e in events if e.source == "solo"}
    totals = defaultdict(Counter)
    for e in events:
        mm, person = roster[e.key]
        row = totals[dataset, mm, e.role]
        row["attempts"] += 1
        row["frames"] += len(e.observations)
        row["detected_frames"] += e.detected
        row["detected_attempts"] += int(e.detected > 0)
        row["completed_capture"] += int(e.measured)
        row["dropped"] += int(e.dropped)
        row["reset"] += int(e.reset)
        row["changed_capture"] += int(
            not e.source.startswith("negative-") and solo[e.key] != e.observations
        )
        row[classify(e, person)] += 1
    return totals


def divergence(solo, prior):
    for index, (fresh, other) in enumerate(zip(solo, prior, strict=False)):
        if fresh != other:
            earlier = solo[index - 1] if index else (0,) * 5
            indexes = [j for j, v in enumerate(fresh) if v > earlier[j]]
            return TURNS[indexes[0]] if len(indexes) == 1 else "other"
    return "none" if len(solo) == len(prior) else "different-length"


def impact(path, attempts):
    events, pairs = load(path)
    progress = defaultdict(list)
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            if line.startswith("D\t"):
                _, _, tag, source, c = line.rstrip("\n").split("\t")
                progress[tag[:5], source].append(counts(c))
    reported = {(event.key, event.source) for event in attempts if event.role == "other"}
    totals = Counter()
    for e in events:
        if e.scenario != "other":
            continue
        reported.remove((e.key, e.source))
        mm = plan(e.dataset)[e.key][0]
        stored = e.source.split("-")[1]
        direct = pairs[e.key, stored][0]
        # These are rounded to five decimals on disk. Do not infer the
        # threshold decision from an exact rounded boundary.
        peak = max(direct)
        overlap = "above" if peak > 0.363 else "below" if peak < 0.363 else "boundary"
        first = divergence(progress[e.key, "solo"], progress[e.key, e.source])
        totals[e.dataset, mm, e.state, first, overlap] += 1
    check(not reported, "missing previous attempt")
    return totals


def export(destination, files):
    totals = {}
    previous = Counter()
    for original, deferred in files:
        dataset, events = read(deferred)
        grouped_rows = grouped(dataset, events)
        check(totals.keys().isdisjoint(grouped_rows), "duplicate suite")
        totals.update(grouped_rows)
        change = impact(original, events)
        check(all(k[0] == dataset for k in change), "different suite")
        previous.update(change)
    destination.mkdir(mode=0o700, parents=True, exist_ok=False)
    table(
        destination,
        "outcomes.csv",
        ["dataset", "mm", "role", *MEASURES],
        ([*key, *(values[name] for name in MEASURES)] for key, values in sorted(totals.items())),
    )
    table(
        destination,
        "first-change.csv",
        ["dataset", "mm", "original", "first_divergence", "isolated_peak", "attempts"],
        ((*key, n) for key, n in sorted(previous.items())),
    )


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("destination", type=Path)
    parser.add_argument(
        "--compare",
        nargs=2,
        type=Path,
        action="append",
        required=True,
        metavar=("ORIGINAL", "DEFERRED"),
    )
    args = parser.parse_args()
    export(args.destination, args.compare)
