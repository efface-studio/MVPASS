"""Inspect *every* roster, separately from the predetermined AC benchmark."""

from collections import Counter

from campaign import SESSIONS
from observations import check
from traces import trace

BLOCKING = ("false_selection", "wrong_identity", "tie_selection")
STATES = (
    "correct",
    "explicit_unknown",
    "member_rejected",
    *BLOCKING,
    "tie_unselected",
    "ambiguous",
    "changed",
    "incomplete",
    "unfinished",
    "empty",
    "presentation",
)


def safety_status(q):
    if q.category == "tie":
        # There is no unique foreground label here.
        return "tie_unselected" if q.winner == "-" else "tie_selection"
    if q.reason == "unknown":
        return "member_rejected" if q.category == "member" else "explicit_unknown"
    return q.outcome


def census(queries):
    """No pooling with primary rates: a visit may occur against many rosters."""
    counts = Counter()
    for q in queries:
        counts[safety_status(q)] += 1
        counts["total"] += 1
        counts["members"] += q.category == "member"
        counts["nonmembers"] += q.category in ("unseen", "not_in_gallery")
        counts["ties"] += q.category == "tie"
    check(
        sum(counts[k] for k in STATES)
        == counts["total"]
        == counts["members"] + counts["nonmembers"] + counts["ties"],
        "unexpected trace status",
    )
    keys = ("total", "members", "nonmembers", "ties", *STATES)
    return {
        **{k: counts[k] for k in keys},
        "blocked": sum(counts[k] for k in BLOCKING),
    }


def incident(visit, q):
    return {
        "visit": visit,
        "camera": q.visit.profile,
        "sample_mm": q.visit.mm,
        "condition": q.visit.condition,
        "subject": q.visit.subject if q.category != "tie" else None,
        "source": q.source,
        "roster": q.ids,
        "selected": q.winner,
        "reason": safety_status(q),
    }


def inspect(choices: list):
    rows = [(key, q) for key, q in choices if safety_status(q) in BLOCKING]
    counts = census(q for _, q in choices)
    check(len(rows) == counts["blocked"], "missing incidents")
    return counts, [incident(key, q) for key, q in rows]


def audit_stills(evidence):
    choices = [(visit, q) for (_, visit, _), q in evidence.queries.items()]
    counts, incidents = inspect(choices)
    return {"rosters": len(evidence.rosters), **counts}, incidents


def read_motion(path, session):
    study, mode = SESSIONS[session]
    clips, _ = trace(
        path, study, mode, solo=session == "ap-solo", paired=session == "ap-pairs"
    )
    return clips


def motion_counts(clips):
    mode = clips[0].mode
    enrollment = [c for c in clips if c.visit.mode == "enroll"]
    scans = [(c.visit_id, c.query()) for c in clips if c.visit.mode == "scan"]
    counts, incidents = inspect(scans)
    return {
        "channel": mode,
        "enrollment": len(enrollment),
        "registered": sum(c.result == "registered" for c in enrollment),
        "within_5s": sum(
            c.result == "registered" and c.elapsed <= 5000 for c in enrollment
        ),
        "enrollment_unfinished": sum(c.result == "unfinished" for c in enrollment),
        "enrollment_conflicts": sum(
            c.result in ("similar", "enrolled") for c in enrollment
        ),
        **counts,
    }, incidents
