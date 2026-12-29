"""Within-visit comparisons of already logged identity decisions."""

from collections import Counter
from itertools import combinations

from measures import outcomes
from observations import check

POLICIES = {"forward": "", "reverse": "reverse-", "largest_example": "max-"}


def members(e, key, source, query):
    singles = [e.queries[*key, f"single-{name}-{source}"] for name in query.ids]
    # All galleries must use the same probes and the same enrolled views.
    check(tuple(s for q in singles for s in q.scores) == query.scores, "score drift")
    hits = [q.winner for q in singles if q.winner != "-"]
    check(
        query.winner == "-" or hits == [query.winner], "unexplained multi-gallery vote"
    )
    return hits


def comparisons(e, camera, mm):
    source = f"{camera}-{mm}"
    order = dict(POLICIES)
    for (src, name), status in sorted(e.singles.items()):
        if src == source and status == "registered":
            order["single-" + name] = f"single-{name}-"
    for method, prefix in order.items():
        queries = []
        controls = Counter()
        for key, v in e.plan.items():
            if v.mode != "probe" or v.profile != camera:
                continue
            q = e.queries[*key, prefix + source]
            queries.append(q)
            hits = members(e, key, source, q)
            if q.category == "unseen":
                controls[q.reason] += 1
                if q.reason != "incomplete":
                    controls[
                        "sole" if len(hits) == 1 else "several" if hits else "none"
                    ] += 1
                    if len(hits) == 1 and q.winner == "-":
                        controls["one_held"] += 1
        yield (
            method,
            queries,
            {
                "unseen_unknown": controls["unknown"],
                "unseen_ambiguous": controls["ambiguous"],
                "unseen_changed": controls["changed"],
                "unseen_no_single_hit": controls["none"],
                "unseen_several_single_hits": controls["several"],
                "unseen_one_single_hit": controls["sole"],
                "unseen_one_held": controls["one_held"],
            },
        )


def roster_rows(evidence):
    for engine, e in evidence.items():
        for camera in e.cameras:
            for mm in (650, 1000):
                for method, qs, c in comparisons(e, camera, mm):
                    roster = qs[0].ids
                    check(all(q.ids == roster for q in qs), "roster drift")
                    yield {
                        "engine": engine,
                        "camera": camera,
                        "registration_mm": mm,
                        "method": method,
                        "members": roster,
                        "size": len(roster),
                        **outcomes(qs),
                        **c,
                    }


def switches(evidence):
    # A fixed never-enrolled visitor set allows paired tests. Comparing
    # enrolled subjects across different rosters would change the population.
    for engine, e in evidence.items():
        for camera in e.cameras:
            for mm in (650, 1000):
                source = f"{camera}-{mm}"
                methods = list(POLICIES.items())
                for (a, first), (b, second) in combinations(methods, 2):
                    cases = Counter()
                    for key in e.plan:
                        v = e.plan[key]
                        if v.mode != "probe" or v.profile != camera:
                            continue
                        x = e.queries[*key, first + source]
                        if x.category != "unseen":
                            continue
                        y = e.queries[*key, second + source]
                        check(y.category == "unseen", "inconsistent holdout")
                        cases[x.winner != "-", y.winner != "-"] += 1
                    yield {
                        "engine": engine,
                        "camera": camera,
                        "registration_mm": mm,
                        "first": a,
                        "second": b,
                        "first_ids": e.rosters[first + source],
                        "second_ids": e.rosters[second + source],
                        "unseen": sum(cases.values()),
                        "selected_in_both": cases[True, True],
                        "first_only": cases[True, False],
                        "second_only": cases[False, True],
                        "neither_including_incomplete": cases[False, False],
                    }
