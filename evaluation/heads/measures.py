"""Denominators for scheduled visits. Do not pool galleries or drop held frames."""

from collections import Counter
from dataclasses import dataclass
from statistics import median

from metrics import summary

from camera import CAMERAS
from decision import Query
from evidence import Evidence
from observations import Frame, check


@dataclass(frozen=True)
class Trial:
    key: str
    query: Query
    frames: tuple[Frame, ...]

    @property
    def visit(self):
        return self.query.visit

    @property
    def width(self):
        # For visits use the median of three actual measurements. Do not
        # replace undetected frames with zero or infer width from distance.
        if all(frame.width > 0 for frame in self.frames):
            return median(frame.width for frame in self.frames)
        return None


def trials(e: Evidence, prefix=None, mm=650, camera=None):
    if prefix is None:
        prefix = "" if e.study == "core" else "reverse-"
    for (ds, key), visit in e.plan.items():
        if visit.mode != "probe":
            continue
        source = f"{prefix}{camera or visit.profile}-{mm}"
        query = e.queries[ds, key, source]
        frames = tuple(e.frames[ds, f"{key}_{i:04}"] for i in range(len(visit.frames)))
        check(query.visit == visit and len(frames) == 3, "wrong visit")
        yield Trial(key, query, frames)


def foreground(f: Frame):
    """Compare measured x to the annotated projection at the eye plane."""
    people = f.visit.frames[f.position].people
    if len(people) < 2:
        return None
    nearest = min(people, key=lambda p: p.distance)
    if sum(p.distance == nearest.distance for p in people) > 1:
        return "held" if f.center < 0 else "selected"
    if f.center < 0:
        return "missing"
    camera = CAMERAS[f.visit.profile]
    x = (f.center - camera.width * 0.5) * nearest.distance / camera.focal
    return "nearest" if abs(x - nearest.x) <= 0.08 else "other"


def frame_counts(frames):
    timings = summary(f.ms for f in frames)
    widths = [f.width for f in frames if f.width]
    return {
        "frames": len(frames),
        "detected": sum(f.faces > 0 for f in frames),
        "measured": len(widths),
        "median_px": median(widths) if widths else None,
        "extracted": sum(f.extracted for f in frames),
        "mean_ms": timings["mean"],
        "p95_ms": timings["p95"],
    }


def outcomes(queries):
    counts = Counter((q.category, q.outcome) for q in queries)
    metrics = {
        "member": ("correct", "wrong_identity"),
        "unseen": ("false_selection",),
        "not_in_gallery": ("false_selection",),
        "tie": ("selected",),
    }
    result = {}
    for category, names in metrics.items():
        n = sum(k for (c, _), k in counts.items() if c == category)
        result[category] = n
        for outcome in names:
            result[category + "_" + outcome] = counts[category, outcome]
        result[category + "_incomplete"] = (
            counts[category, "incomplete"] + counts[category, "unfinished"]
        )
    check(sum(result[k] for k in metrics) == len(queries), "unknown category")
    return result
