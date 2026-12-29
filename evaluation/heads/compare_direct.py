"""Isolate the decision rule. Direct and candidate must share frames and rosters."""

import json
from collections import Counter

from compare_safety import BLOCKING, census, safety_status
from observations import check

GOOD = ("correct", "explicit_unknown")


def require_same_evidence(direct, candidate):
    """Reject comparisons if even a single registration, measurement or key differs."""
    for field in (
        "plan",
        "frames",
        "registrations",
        "singles",
        "pairs",
        "rosters",
        "groups",
    ):
        check(
            getattr(direct, field, None) == getattr(candidate, field, None),
            f"different {field} in direct control",
        )
    check(direct.queries.keys() == candidate.queries.keys(), "different control visits")


def describe(a, b):
    check(a.keys() == b.keys(), "missing control decision")
    left = census(a.values())
    right = census(b.values())
    transitions = Counter()
    for key, old in a.items():
        new = b[key]
        check(
            (old.visit, old.source, old.ids) == (new.visit, new.source, new.ids),
            "different comparative context",
        )
        transitions[safety_status(old), safety_status(new)] += 1
    gains = sum(n for (x, y), n in transitions.items() if x not in GOOD and y in GOOD)
    losses = sum(n for (x, y), n in transitions.items() if x in GOOD and y not in GOOD)
    stopped = sum(
        n for (x, y), n in transitions.items() if x in BLOCKING and y not in BLOCKING
    )
    introduced = sum(
        n for (x, y), n in transitions.items() if x not in BLOCKING and y in BLOCKING
    )
    check(gains - losses == sum(right[k] - left[k] for k in GOOD), "hit mismatch")
    check(stopped - introduced == left["blocked"] - right["blocked"], "risk mismatch")
    metrics = {
        **{"direct_" + k: v for k, v in left.items()},
        **{"candidate_" + k: v for k, v in right.items()},
        "gains": gains,
        "losses": losses,
        "stopped": stopped,
        "introduced": introduced,
        "to_rejection": sum(
            n
            for (x, y), n in transitions.items()
            if x in BLOCKING and y == "explicit_unknown"
        ),
        "to_correct": sum(
            n for (x, y), n in transitions.items() if x in BLOCKING and y == "correct"
        ),
        "to_hold": sum(
            n
            for (x, y), n in transitions.items()
            if x in BLOCKING and y not in (*BLOCKING, *GOOD)
        ),
        "member_loss": sum(
            n for (x, y), n in transitions.items() if x == "correct" and y != "correct"
        ),
    }
    check(
        stopped == sum(metrics[k] for k in ("to_rejection", "to_correct", "to_hold")),
        "lost prevented case",
    )
    matrix = [
        {"direct": x, "candidate": y, "count": n}
        for (x, y), n in sorted(transitions.items())
    ]
    return metrics, matrix


def contrasts(direct, candidate):
    """Keep primary visits, unsafe cases and score evidence on affected galleries."""
    for (dataset, visit, src), a in direct.items():
        b = candidate[dataset, visit, src]
        primary = src == f"{a.visit.profile}-650"
        x, y = safety_status(a), safety_status(b)
        if not primary and x not in BLOCKING and y not in BLOCKING:
            continue
        yield {
            "dataset": dataset,
            "visit": visit,
            "source": src,
            "ids": a.ids,
            "subject": a.visit.subject if a.category != "tie" else None,
            "same_camera_650": int(primary),
            "direct": x,
            "candidate": y,
            "direct_selected": a.winner,
            "candidate_selected": b.winner,
            "direct_scores": json.dumps(a.scores, allow_nan=False),
            "candidate_scores": json.dumps(b.scores, allow_nan=False),
        }


def comparison(report, scope, direct, candidate):
    require_same_evidence(direct, candidate)
    stats, matrix = describe(direct.queries, candidate.queries)
    report.append("direct_summary", scope, [stats])
    report.append("direct_transitions", scope, matrix)
    report.append("direct_visits", scope, contrasts(direct.queries, candidate.queries))
