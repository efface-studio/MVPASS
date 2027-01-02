"""Cross-check the recorded galleries by recomputing conflicts from pair rows."""

from itertools import combinations

from evidence import Evidence
from observations import check


def independent(ids, conflicts):
    return all(tuple(sorted(pair)) not in conflicts for pair in combinations(ids, 2))


def greedy(ids, conflicts):
    kept = ""
    for name in ids:
        if independent(kept + name, conflicts):
            kept += name
    return kept or "-"


def validate_orders(e: Evidence) -> None:
    # The initial core run recorded only the original registration order.
    if not e.singles and e.study in ("core", "smoke"):
        check(
            not e.pairs and len(e.rosters) == 2 * len(e.cameras), "unexpected control"
        )
        return

    expected = {
        (src, e.plan[key].subject) for key, (src, _, _) in e.registrations.items()
    }
    check(set(e.singles) == expected, "unexpected enrollment candidates")
    check(
        set(e.singles.values()) <= {"registered", "incomplete", "inconsistent"},
        "solo status",
    )
    for (src, a, b), (blocked, high, med, n) in e.pairs.items():
        check(
            e.singles[src, a] == e.singles[src, b] == "registered", "unregistered pair"
        )
        check(bool(blocked) == (n > 0) and high >= med, "pair evidence")

    for source in {src for src, _ in expected}:
        valid = sorted(
            name
            for (src, name), result in e.singles.items()
            if src == source and result == "registered"
        )
        blocked = {
            (a, b) for (src, a, b), data in e.pairs.items() if src == source and data[0]
        }
        check(e.rosters[source] == greedy(valid, blocked), "forward gallery")
        check(
            e.rosters["reverse-" + source] == greedy(reversed(valid), blocked),
            "reverse gallery",
        )
        largest = e.rosters["max-" + source].strip("-")
        check(
            set(largest) <= set(valid) and independent(largest, blocked),
            "invalid subset",
        )
        check(
            not any(
                independent(ids, blocked)
                for ids in combinations(valid, len(largest) + 1)
            ),
            "larger subset exists",
        )
