"""One row per observation or visit. Every row identifies its measurement scope."""

import csv
from itertools import chain
from pathlib import Path

from campaign import Campaign
from measures import foreground, trials
from observations import check


def save(folder: Path, name: str, rows):
    with (folder / (name + ".csv")).open("x", encoding="utf-8-sig", newline="") as out:
        stream = iter(rows)
        first = next(stream)
        writer = csv.DictWriter(out, fieldnames=list(first))
        writer.writeheader()
        for row in chain([first], stream):
            check(first.keys() == row.keys(), f"column mismatch {name}")
            # Text is intended for display, never for spreadsheet formulas.
            check(
                not any(
                    isinstance(value, str)
                    and value != "-"
                    and value.lstrip().startswith(("=", "+", "-", "@"))
                    for value in row.values()
                ),
                "unsafe cell",
            )
            writer.writerow(row)


def scene(visit):
    return {
        "camera": visit.profile,
        "subject": visit.subject,
        "mm": visit.mm,
        "condition": visit.condition,
    }


def observations(c: Campaign):
    for (engine, study), e in c.stills.items():
        for (_, key), f in e.frames.items():
            yield {
                "engine": engine,
                "study": study,
                "frame": key,
                "task": f.visit.mode,
                **scene(f.visit),
                "faces": f.faces,
                "width_px": f.width or None,
                "x_px": f.center if f.center >= 0 else None,
                "foreground": foreground(f),
                "phase": f.phase,
                "extracted": int(f.extracted),
                "frame_ms": f.ms,
            }


def match(q):
    return {
        "source": q.source,
        "gallery": q.ids,
        "truth": q.category,
        "reason": q.reason,
        "selected": q.winner if q.winner != "-" else None,
        "outcome": q.outcome,
    }


def queries(c: Campaign):
    for (engine, study), e in c.stills.items():
        for t in trials(e):
            yield {
                "engine": engine,
                "study": study,
                "visit": t.key,
                **scene(t.visit),
                "median_px": t.width,
                "detected": sum(f.faces > 0 for f in t.frames),
                "extracted": sum(f.extracted for f in t.frames),
                **match(t.query),
            }


def enrollments(c: Campaign):
    for name, clips in c.motion.items():
        for clip in clips:
            if clip.visit.mode != "enroll":
                continue
            counts = (
                c.counts[f"{clip.visit_id}_{len(clip.history) - 1:04}"]
                if name == "ap-solo"
                else (None,) * 5
            )
            yield {
                "run": name,
                "visit": clip.visit_id,
                "sensor": clip.mode,
                **scene(clip.visit),
                "source": clip.source,
                "before": clip.before,
                "after": clip.after,
                "outcome": clip.result,
                "last_input_ms": clip.elapsed,
                "frames": len(clip.history),
                "max_front_pct": max(s.front for s in clip.history),
                "max_progress_pct": max(s.total for s in clip.history),
                "last_hint": clip.history[-1].hint,
                **dict(
                    zip(("front", "left", "right", "up", "down"), counts, strict=True)
                ),
            }


def scans(c: Campaign):
    for name, clips in c.motion.items():
        for clip in clips:
            if clip.visit.mode == "scan":
                yield {
                    "run": name,
                    "visit": clip.visit_id,
                    "sensor": clip.mode,
                    **scene(clip.visit),
                    **match(clip.query()),
                    "last_input_ms": clip.elapsed,
                    "frames": len(clip.history),
                    "last_hint": clip.history[-1].hint,
                }


def export_trials(folder: Path, c: Campaign):
    for rows in (observations, queries, enrollments, scans):
        save(folder, rows.__name__, rows(c))
