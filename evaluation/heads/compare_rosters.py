"""Independent guard for a trial with fresh enrollment instead of forced AC."""

from collections import defaultdict
from dataclasses import dataclass

from camera import CAMERAS
from compare_safety import census, safety_status
from compare_trials import registration_rows
from measures import trials
from observations import check

COHORTS = ("member", "held", "unseen", "novel")
FRESH = ("third", "fourth", "fifth")


def cohort(q, enrolled, outsiders="QR"):
    who = q.visit.subject
    if who in q.ids:
        return "member"
    if who in enrolled:
        return "held"
    if who in "EF":
        return "unseen"
    check(who in outsiders, "unexpected unregistered subject")
    return "novel"


def cell(rows):
    counts = census(rows)
    passed = counts["correct"] + counts["explicit_unknown"]
    return {
        **counts,
        "hits": passed,
        "meets_95": int(passed * 100 >= len(rows) * 95) if rows else None,
    }


@dataclass(frozen=True)
class NewRoster:
    registrations: list[dict]
    cells: list[dict]
    visits: list[dict]
    frames: list[dict]
    scores: list[dict]


def score_rows(q):
    if q.ids == "-":
        check(
            q.reason in ("empty", "incomplete") and not q.scores,
            "result without a gallery",
        )
        return
    if q.reason == "incomplete":
        check(not q.scores, "scores without three extracts")
        values = [None] * len(q.ids)
    else:
        check(
            q.reason != "empty" and len(q.scores) == len(q.ids), "missing paired scores"
        )
        values = q.scores
    for name, value in zip(q.ids, values, strict=True):
        yield {"reference": name, "diagnostic": value}


def fresh(e):
    check(e.study in FRESH and set(e.cameras) == set(CAMERAS), "fresh study coverage")
    check(len(e.registrations) == 6 * 2 * len(CAMERAS), "fresh enrollment count")
    regs = registration_rows(e)
    enrolled = {r["subject"] for r in regs}
    visitors = {v.subject for v in e.plan.values() if v.mode == "probe"}
    outsiders = visitors - enrolled - set("EF")
    check(
        len(enrolled) == 6
        and not (enrolled & set("EF"))
        and len(outsiders) == 2
        and len(visitors) == 10,
        "fresh enrollment set",
    )
    grouped = defaultdict(list)
    visits = []
    frames = []
    scores = []
    for t in trials(e, prefix=""):
        q = t.query
        v = q.visit
        check(q.source == f"{v.profile}-650", "primary gallery")
        check(
            len(t.frames) == 3
            and (q.reason == "incomplete") == any(not f.extracted for f in t.frames),
            "fresh frame evidence",
        )
        group = cohort(q, enrolled, outsiders)
        grouped[v.profile, group].append(q)
        key = {
            "camera": v.profile,
            "visit": t.key,
            "subject": v.subject,
            "condition": v.condition,
            "mm": v.mm,
        }
        scores.extend({**key, **row} for row in score_rows(q))
        visits.append(
            {
                **key,
                "cohort": group,
                "roster": q.ids,
                "winner": q.winner,
                "reason": q.reason,
                "verdict": safety_status(q),
                "width": t.width,
                "extracted": sum(f.extracted for f in t.frames),
            }
        )
        for f in t.frames:
            frames.append(
                {
                    **key,
                    "frame": f.position,
                    "width": f.width,
                    "phase": f.phase,
                    "faces": f.faces,
                    "extracted": int(f.extracted),
                    "pad": f.pad,
                    "frame_ms": f.ms,
                }
            )
    cells = []
    for cam in CAMERAS:
        check(sum(len(grouped[cam, g]) for g in COHORTS) == 40, "visit count")
        for g in COHORTS:
            rows = grouped.pop((cam, g))
            roster = e.rosters[f"{cam}-650"]
            check(all(q.ids == roster for q in rows), "unstable roster")
            cells.append({"camera": cam, "roster": roster, "cohort": g, **cell(rows)})
    check(not grouped, "unexpected cohort")
    return NewRoster(regs, cells, visits, frames, scores)


def paired_fresh(before, after):
    """Compare results only when the two galleries contain the same people."""
    for a, b in zip(before.visits, after.visits, strict=True):
        names = ("camera", "visit", "subject", "condition", "mm")
        check(all(a[n] == b[n] for n in names), "different visit")
        paired = a["roster"] == b["roster"]
        values = {"correct", "explicit_unknown"}
        yield {
            **{n: a[n] for n in names},
            "same_gallery": int(paired),
            "before_gallery": a["roster"],
            "after_gallery": b["roster"],
            "before_verdict": a["verdict"],
            "after_verdict": b["verdict"],
            "delta": int(b["verdict"] in values) - int(a["verdict"] in values)
            if paired
            else None,
        }
