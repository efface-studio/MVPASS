"""Scope complementary roster checks without mixing them with live authentication."""

from collections import defaultdict

from camera import CAMERAS
from compare_safety import census
from observations import check


def source_kind(name):
    parts = name.split("-")
    check(
        len(parts) >= 2 and parts[-1] in ("650", "1000") and parts[-2] in CAMERAS,
        "unknown reference source",
    )
    if len(parts) == 2:
        return "sequence"
    check(
        parts[0] in ("seq", "rev", "single", "reverse", "max", "back", "pool"),
        "unclassified diagnostic",
    )
    return parts[0]


def qualified(hits, total):
    return int(100 * hits >= 95 * total) if total else None


def gallery_scenes(evidence):
    """Count each comparison once, retaining its scene and gallery origin."""
    groups = defaultdict(list)
    for query in evidence.queries.values():
        source = query.source
        method = source_kind(source)
        camera = query.visit.profile
        if source == f"{camera}-650":
            scope = "primary"
        elif source.split("-")[-2] == camera:
            scope = "same"
        else:
            scope = "cross"
        groups[query.visit.condition, method, scope].append(query)
    for (scene, method, scope), rows in sorted(groups.items()):
        counts = census(rows)
        # Ambiguity and an explicit refusal have different meanings.
        members = [q for q in rows if q.category == "member"]
        held = census(members)
        yield {
            "scene": scene,
            "method": method,
            "scope": scope,
            **counts,
            "member_ambiguous": held["ambiguous"],
            "member_changed": held["changed"],
            "member_incomplete": held["incomplete"],
        }


def split(evidence):
    """Each auxiliary decision is assigned exactly once, even when no faces match."""
    buckets = defaultdict(list)
    for q in evidence.queries.values():
        camera = q.visit.profile
        method = source_kind(q.source)
        transfer = "same" if camera == q.source.split("-")[-2] else "cross"
        buckets[method, camera, transfer, q.source].append(q)
    detail = []
    groups = defaultdict(list)
    for (method, camera, transfer, source), items in sorted(buckets.items()):
        c = census(items)
        row = {
            "method": method,
            "camera": camera,
            "scope": transfer,
            "source": source,
            "roster": items[0].ids,
            "member_target": qualified(c["correct"], c["members"]),
            "rejection_target": qualified(c["explicit_unknown"], c["nonmembers"]),
            **c,
        }
        detail.append(row)
        groups[method].append(row)

    def summarize(method, rows):
        out = {"method": method}
        for key in (
            "total",
            "members",
            "nonmembers",
            "correct",
            "explicit_unknown",
            "blocked",
            "changed",
            "incomplete",
            "ambiguous",
            "ties",
            "tie_selection",
            "empty",
        ):
            out[key] = sum(r[key] for r in rows)
        for key in ("member", "rejection"):
            rates = [r[f"{key}_target"] for r in rows]
            out[f"{key}_met"] = rates.count(1)
            out[f"{key}_missed"] = rates.count(0)
            out[f"{key}_absent"] = rates.count(None)
        return out

    totals = [summarize(method, rows) for method, rows in groups.items()]
    check(
        sum(x["total"] for x in totals) == len(evidence.queries),
        "lost supplementary comparison",
    )
    return detail, totals


def record_scope(report, key, evidence, expected, *, repeat=False):
    rows, totals = split(evidence)
    for column in (
        "total",
        "members",
        "nonmembers",
        "ties",
        "correct",
        "explicit_unknown",
        "blocked",
    ):
        check(
            sum(r[column] for r in totals) == expected[column], "scope count mismatch"
        )
    scope = {**key, "repeat": int(repeat)}
    report.append("scope_detail", scope, rows)
    report.append("scope_summary", scope, totals)
