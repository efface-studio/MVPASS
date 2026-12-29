"""Paired rates over every scheduled visit. A missing decision is a failure."""

from collections import Counter, defaultdict

from metrics import summary

from camera import CAMERAS
from compare_trials import GROUPS, STAGES, verdict
from observations import check

RESULTS = (
    "correct",
    "wrong_identity",
    "rejected_member",
    "ambiguous",
    "changed",
    "incomplete",
)
SIDES = ("before", "after")


def stats(items, side):
    rows = [getattr(x, side) for x in items]
    decisions = Counter(verdict(row.query) for row in rows)
    check(sum(decisions[k] for k in RESULTS) == len(rows) > 0, "unknown outcome")
    frames = [f for row in rows for f in row.frames]
    runtime = summary(f.ms for f in frames)
    hits = decisions["correct"]
    return {
        **{result: decisions[result] for result in RESULTS},
        "total": len(rows),
        "rate": hits / len(rows),
        "meets_95": int(100 * hits >= 95 * len(rows)),
        "frames": len(frames),
        "detected": sum(f.faces > 0 for f in frames),
        "extracted": sum(f.extracted for f in frames),
        "pad_scores": sum(f.pad is not None for f in frames),
        "frame_ms_mean": runtime["mean"],
        "frame_ms_p95": runtime["p95"],
    }


def paired(items):
    before = stats(items, "before")
    after = stats(items, "after")
    changes = Counter(
        (verdict(v.before.query) == "correct", verdict(v.after.query) == "correct")
        for v in items
    )
    up = changes[False, True]
    down = changes[True, False]
    check(up - down == after["correct"] - before["correct"], "change counts")
    return {
        **{"before_" + key: value for key, value in before.items()},
        **{"after_" + key: value for key, value in after.items()},
        "gained": up,
        "lost": down,
        "still_wrong": changes[False, False],
        "always_correct": changes[True, True],
    }


def cells(items):
    groups = defaultdict(list)
    for x in items:
        groups[x.before.visit.profile, x.cohort].append(x)
    trial = items[0]
    for camera in CAMERAS:
        for group, labels in GROUPS.items():
            if trial.study == "core" and group == "novel":
                continue
            selected = groups.pop((camera, group))
            check(
                Counter(x.before.visit.subject for x in selected)
                == {s: STAGES[trial.study] for s in labels},
                "unexpected visit counts",
            )
            yield {
                "engine": trial.engine,
                "study": trial.study,
                "camera": camera,
                "cohort": group,
                "subjects": labels,
                **paired(selected),
            }
    check(not groups, "uncounted visits")


def event(x):
    v = x.before.visit
    return {
        "engine": x.engine,
        "study": x.study,
        "camera": v.profile,
        "visit": x.before.key,
        "cohort": x.cohort,
        "subject": v.subject,
        "mm": v.mm,
        "condition": v.condition,
    }


def visit_row(x):
    row = event(x)
    for side in SIDES:
        t = getattr(x, side)
        q = t.query
        row.update(
            {
                side + "_verdict": verdict(q),
                side + "_decision": q.reason,
                side + "_winner": q.winner,
                side + "_width": t.width,
                side + "_extracted": sum(f.extracted for f in t.frames),
                side + "_pad_scores": sum(f.pad is not None for f in t.frames),
                **{
                    side + "_diagnostic_" + name: score
                    for name, score in zip(q.ids, q.scores or (None, None), strict=True)
                },
            }
        )
    return row


def frame_rows(items):
    for x in items:
        for i, frame in enumerate(x.before.visit.frames):
            row = {**event(x), "frame": i, "input_ms": frame.ms}
            for side in SIDES:
                f = getattr(x, side).frames[i]
                row.update(
                    {
                        side + "_faces": f.faces,
                        side + "_width": f.width,
                        side + "_phase": f.phase,
                        side + "_extracted": int(f.extracted),
                        side + "_pad": f.pad,
                        side + "_frame_ms": f.ms,
                    }
                )
            yield row
