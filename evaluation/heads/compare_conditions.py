"""Track why difficult views fail. Count frame diagnostics separately from visits."""

from collections import Counter, defaultdict

from compare_safety import census
from compare_scope import qualified
from compare_visibility import bucket
from measures import foreground, frame_counts, trials
from observations import check


def assignments(study, trial):
    """Keep a missing face width out of the measured bands but not out of the visit set."""
    if study == "stress":
        yield "scene", trial.visit.condition
    elif study == "bands":
        yield "distance", str(trial.visit.mm)
        yield "width", bucket(trial.width) if trial.width is not None else "missing"
    else:
        raise ValueError("unsupported camera test")


def measure(items):
    result = census(t.query for t in items)
    frames = [frame for t in items for frame in t.frames]
    failures = Counter(f.phase for f in frames if not f.extracted)
    locations = Counter(foreground(f) for f in frames)
    samples = frame_counts(frames)
    check(
        sum(failures.values()) + samples["extracted"]
        == samples["frames"]
        == 3 * result["total"],
        "camera phase coverage",
    )
    return {
        **samples,
        "pad_recorded": sum(f.pad is not None for f in frames),
        "no_face": failures["none"],
        "landmarks": failures["landmarks"],
        "closer": failures["closer"],
        "crowd": failures["crowd"],
        "other_phase": sum(
            v
            for k, v in failures.items()
            if k not in ("none", "landmarks", "closer", "crowd")
        ),
        "nearest": locations["nearest"],
        "other_position": locations["other"],
        "missing_position": locations["missing"],
        "tie_held": locations["held"],
        "tie_chosen": locations["selected"],
        "member_target": qualified(result["correct"], result["members"]),
        "rejection_target": qualified(result["explicit_unknown"], result["nonmembers"]),
        **result,
    }


def diagnose(e):
    """Use the same-camera 0.65 m enrollment order, including every scheduled probe."""
    observed = list(trials(e, prefix=""))
    groups = defaultdict(list)
    subsets = defaultdict(list)
    causes = Counter()
    for t in observed:
        for axis, name in assignments(e.study, t):
            groups[axis, name].append(t)
            subsets[axis, name, t.visit.profile, t.visit.mm].append(t)
        for f in t.frames:
            if not f.extracted:
                causes[t.visit.profile, t.visit.mm, t.visit.condition, f.phase] += 1
    rows = [
        {"axis": axis, "group": name, **measure(items)}
        for (axis, name), items in groups.items()
    ]
    detail = [
        {"axis": axis, "group": name, "camera": camera, "mm": mm, **measure(items)}
        for (axis, name, camera, mm), items in subsets.items()
    ]
    issues = [
        {
            "camera": camera,
            "mm": mm,
            "condition": condition,
            "phase": phase,
            "frames": count,
        }
        for (camera, mm, condition, phase), count in sorted(causes.items())
    ]
    check(observed, "missing sensitivity study")
    for axis in {r["axis"] for r in rows}:
        for table in (rows, detail):
            part = [r for r in table if r["axis"] == axis]
            check(sum(r["total"] for r in part) == len(observed), "lost camera trial")
            check(
                sum(r["frames"] - r["extracted"] for r in part) == sum(causes.values()),
                "lost phase",
            )
    return rows, detail, issues
