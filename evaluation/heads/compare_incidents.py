"""Separate repeated gallery comparisons from distinct visits at risk."""

from collections import defaultdict

from observations import check

KEYS = ("subject", "selected", "reason")


def describe(rows):
    return {
        "selections": len(rows),
        "unique_visits": len({(r["camera"], r["visit"]) for r in rows}),
        "sources": len({r["source"] for r in rows}),
        "camera_count": len({r["camera"] for r in rows}),
    }


def pairs(incidents):
    groups = defaultdict(list)
    for r in incidents:
        groups[tuple(r[name] for name in KEYS)].append(r)
    for labels, rows in sorted(groups.items(), key=lambda x: -len(x[1])):
        counts = describe(rows)
        methods = ("single", "reverse", "max", "seq", "rev", "pool", "back")
        for name in methods:
            counts[name] = sum(r["source"].startswith(name + "-") for r in rows)
        counts["forward"] = len(rows) - sum(counts[m] for m in methods)
        check(counts["forward"] >= 0, "unknown scope")
        yield {**dict(zip(KEYS, labels, strict=True)), **counts}


def breakdown(incidents):
    groups = list(pairs(incidents))
    check(sum(x["selections"] for x in groups) == len(incidents), "incident count")
    return {**describe(incidents), "identity_pairs": len(groups)}, groups
