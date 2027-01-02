"""Replay enrollment order using only previously observed, pairwise conflicts."""

from collections import Counter
from itertools import combinations, permutations
from math import factorial

from observations import check
from registries import independent


def arrangements(candidates, blocked):
    """One count for each unordered final set, over all orders of <= 8 people."""
    ids = tuple(sorted(candidates))
    check(0 < len(ids) <= 8 and len(set(ids)) == len(ids), "candidate count")
    check(blocked <= set(combinations(ids, 2)), "unknown conflict pair")
    # Each new candidate is either admitted or conflicts with someone already
    # present. Counts are not probabilities of actual real-world enrollments.
    bits = {name: 1 << i for i, name in enumerate(ids)}
    deny = {b: 0 for b in bits.values()}
    for a, b in blocked:
        deny[bits[a]] |= bits[b]
        deny[bits[b]] |= bits[a]
    counts = Counter()
    for order in permutations(bits.values()):
        active = 0
        for b in order:
            if not active & deny[b]:
                active |= b
        counts[active] += 1
    result = {
        "".join(name for name in ids if bits[name] & mask): count
        for mask, count in counts.items()
    }
    # Every inclusion-maximal, conflict-free set can occur by trying it
    # first. This independently checks the exact set of reachable outcomes.
    expected = {
        "".join(group)
        for size in range(1, len(ids) + 1)
        for group in combinations(ids, size)
        if independent(group, blocked)
        and all(
            not independent((*group, extra), blocked) for extra in set(ids) - set(group)
        )
    }
    check(
        expected == result.keys() and sum(result.values()) == factorial(len(ids)),
        "order counts",
    )
    return dict(sorted(result.items()))


def census(e):
    """Compute counts per reference set without consulting any visit scores."""
    for profile in e.cameras:
        for mm in (650, 1000):
            source = f"{profile}-{mm}"
            valid = sorted(
                name
                for (src, name), status in e.singles.items()
                if src == source and status == "registered"
            )
            blocked = {
                (a, b)
                for (src, a, b), row in e.pairs.items()
                if src == source and row[0]
            }
            counts = arrangements(valid, blocked)
            yield profile, mm, counts


def order_rows(evidence):
    for engine, e in evidence.items():
        for camera, mm, counts in census(e):
            for ids, count in counts.items():
                yield {
                    "engine": engine,
                    "camera": camera,
                    "registration_mm": mm,
                    "members": ids,
                    "size": len(ids),
                    "orders": count,
                    "all_orders": sum(counts.values()),
                }


def collision_rows(evidence):
    for engine, e in evidence.items():
        for (src, a, b), (blocked, high, med, hits) in sorted(e.pairs.items()):
            camera, mm = src.split("-")
            yield {
                "engine": engine,
                "camera": camera,
                "registration_mm": int(mm),
                "pair": a + b,
                "conflict": blocked,
                "above_reference": hits,
                "comparisons": 25,
                "median": med,
                "maximum": high,
            }
