"""Reconstruct time-ordered trials, with camera completion distinct from matching."""

from collections import defaultdict
from dataclasses import dataclass

from decision import Query, check_ids
from observations import check, lines, number, read_frame, schedule, unique
from protocol import Visit


@dataclass(frozen=True)
class Step:
    ms: int
    faces: int
    front: int
    total: int
    detail: str
    hint: str
    cpu_ms: float


@dataclass(frozen=True)
class Clip:
    visit: Visit
    visit_id: str
    mode: str
    source: str
    before: str
    after: str
    result: str
    winner: str
    elapsed: int
    history: tuple[Step, ...]

    def query(self):
        check(self.visit.mode == "scan", "not a visit")
        return Query(self.visit, self.source, self.before, self.result, self.winner, ())


def trace(path, study, mode, solo=False, paired=False):
    check(not (paired and solo), "invalid campaign")

    def enrollment_source(v):
        if paired:
            return f"paired-{v.subject}-{v.mm}"
        return ("solo-" if solo else "capture-") + str(v.mm)

    camera = "hd" if study == "short" else "fhd"
    plan = schedule(study, [camera])
    control = schedule("extended", [camera]) if not (solo or paired) else {}
    history = defaultdict(list)
    clips = {}
    galleries = {}
    fixed = {}
    directions = {}
    references = set()
    for row in lines(path, {"T", "M", "B", "F", "D"}):
        if row[0] == "F":
            check(
                bool(control)
                and row[1] == "extended-" + camera
                and row[2] not in references,
                "control frame",
            )
            read_frame(row, control)
            references.add(row[2])
            continue
        if row[0] == "B":
            _, cam, subject, status, labels = row
            check(
                bool(control)
                and cam == camera
                and status in {"registered", "incomplete", "overlap", "inconsistent"},
                "control",
            )
            check_ids(labels)
            unique(fixed, subject, status)
            src = "reference-650"
            prior = galleries.get(src, "-").strip("-")
            check(
                labels.strip("-")
                == prior + (subject if status == "registered" else ""),
                "control history",
            )
            galleries[src] = labels
            continue
        if row[0] == "D":
            _, dataset, key, counts = row
            check(solo and (dataset, key[:5]) in plan, "isolated visit")
            sample = tuple(map(int, counts.split(",")))
            check(
                len(sample) == 5 and all(0 <= value <= 3 for value in sample),
                "direction",
            )
            unique(directions, key, sample)
            continue
        kind, ds, tag, channel, src, *fields = row
        visit = plan[ds, tag[:5]]
        check(mode == channel and tag[:5].isdigit(), "wrong sensor or visit")
        key = (src, tag[:5])
        enrolling = visit.mode == "enroll"
        if enrolling:
            check(
                src == enrollment_source(visit),
                "incorrect registration distance",
            )
        else:
            check(
                not solo and src in galleries and galleries[src] != "-", "empty gallery"
            )
        if kind == "T":
            ms, faces, front, total, detail, hint, cost = fields
            i = len(history[key])
            check(
                tag == f"{tag[:5]}_{i:04}"
                and i < len(visit.frames)
                and int(ms) == visit.frames[i].ms,
                "timestamp",
            )
            check(key not in clips and int(faces) >= 0, "frame after decision")
            check(
                (0 <= int(front) <= 100 and 0 <= int(total) <= 100)
                if enrolling
                else (front == total == "-1"),
                "progress",
            )
            history[key].append(
                Step(
                    int(ms),
                    int(faces),
                    int(front),
                    int(total),
                    detail,
                    hint,
                    number(cost),
                )
            )
            continue
        before, status, winner, when, after = fields
        check_ids(before)
        check_ids(after)
        check(
            before == ("-" if solo else galleries.get(src, "-")),
            "unexpected roster before trial",
        )
        check(
            len(tag) == 5 and history[key] and history[key][-1].ms == int(when),
            "missing trial frames",
        )
        if status == "unfinished":
            check(int(when) == visit.frames[-1].ms, "truncated recording")
        if enrolling:
            check(
                status
                in {
                    "unfinished",
                    "registered",
                    "enrolled",
                    "similar",
                    "inconsistent",
                    "presentation",
                },
                "enrollment status",
            )
            check(
                after.strip("-")
                == before.strip("-")
                + (visit.subject if status == "registered" else ""),
                "wrong enrollment",
            )
            check(winner == "-", "registration cannot identify")
            if not solo:
                galleries[src] = after
        else:
            check(
                status
                in {
                    "match",
                    "unknown",
                    "ambiguous",
                    "changed",
                    "unfinished",
                    "presentation",
                },
                "visit status",
            )
            check(
                before == after
                and (
                    (
                        status == "match"
                        and len(winner) == 1
                        and winner != "-"
                        and winner in before
                    )
                    or (status != "match" and winner == "-")
                ),
                "visit decision",
            )
        unique(
            clips,
            key,
            Clip(
                visit,
                tag,
                mode,
                src,
                before,
                after,
                status,
                winner,
                int(when),
                tuple(history[key]),
            ),
        )
    check(history.keys() == clips.keys(), "missing terminal decision")
    if solo:
        expected = {
            f"{visit}_{i:04}"
            for (_, visit), c in clips.items()
            for i in range(len(c.history))
        }
        check(directions.keys() == expected, "incomplete sector progress")
    elif paired:
        check(not fixed and not references, "unexpected reference")
    else:
        check(
            set(fixed) == set("ABCDGHIJ") and galleries["reference-650"] != "-",
            "incomplete fixed control",
        )
        check(
            references
            == {
                f"{visit_id}_{position:04}"
                for (_, visit_id), visit in control.items()
                if visit.mode == "reference" and visit.mm == 650
                for position in range(len(visit.frames))
            },
            "wrong reference frames",
        )
    for (_, key), v in plan.items():
        if v.mode == "enroll":
            check(
                (enrollment_source(v), key) in clips,
                "missing registration",
            )
        elif not solo:
            for src, ids in galleries.items():
                if ids != "-":
                    check((src, key) in clips, "missing camera visit")
    return list(clips.values()), directions
