"""Describe observed 1:1 score distributions and enrollment conflicts."""

from collections import Counter, defaultdict
from math import ceil
from statistics import median

from observations import check
from verification import REFERENCE


def describe(queries):
    counts = Counter(q.reason for q in queries)
    scores = sorted(q.scores[0] for q in queries if q.scores)
    n = len(scores)
    check(n + counts["incomplete"] == len(queries), "missing diagnostic score")

    def rank(pct):
        return scores[ceil(n * pct / 100) - 1] if n else None

    return {
        "visits": len(queries),
        "measured": n,
        "incomplete": counts["incomplete"],
        "p05": rank(5),
        "median": median(scores) if n else None,
        "p95": rank(95),
        "score_ge_reference": sum(s >= REFERENCE for s in scores),
        "matches": counts["match"],
        "unknown": counts["unknown"],
        "ambiguous": counts["ambiguous"],
        "changed": counts["changed"],
    }


def samples(e, mm):
    """Pair outcome versus conflict in the matching five-view reference sets."""
    for (_, _, src), q in e.queries.items():
        if not src.startswith("single-"):
            continue
        _, name, cam, distance = src.split("-")
        if q.visit.profile != cam or int(distance) != mm:
            continue
        check(q.ids == name, "invalid single gallery")
        if q.category != "not_in_gallery":
            yield q, q.category, None
            continue
        a, b = sorted((name, q.visit.subject))
        conflict, _, _, hits = e.pairs[f"{cam}-{mm}", a, b]
        yield q, "conflict" if conflict else "separate", hits


def distribution_rows(evidence):
    for engine, e in evidence.items():
        for mm in (650, 1000):
            groups = defaultdict(list)
            for q, kind, _ in samples(e, mm):
                groups[kind].append(q)
            for kind, qs in sorted(groups.items()):
                yield {
                    "engine": engine,
                    "registration_mm": mm,
                    "population": kind,
                    "reference": REFERENCE,
                    **describe(qs),
                }


def by_subject(evidence):
    for engine, e in evidence.items():
        for mm in (650, 1000):
            groups = defaultdict(list)
            for q, kind, hits in samples(e, mm):
                key = q.visit.profile, q.ids, q.visit.subject, kind, hits
                groups[key].append(q)
            for (cam, ids, subject, kind, hits), qs in sorted(groups.items()):
                yield {
                    "engine": engine,
                    "camera": cam,
                    "registration_mm": mm,
                    "enrolled": ids,
                    "visitor": subject,
                    "population": kind,
                    "registration_hits_25": hits,
                    **describe(qs),
                }
