"""Report every attempt; distinguish an explicit rejection from missing evidence."""

import argparse
import json
from collections import Counter
from pathlib import Path

from arc_log import ArcLog, scenario
from evidence import Evidence
from oblique import PAIRINGS
from observations import check
from registries import validate_orders


def group(q):
    if q.category == "tie":
        return "tie"
    if q.category == "member":
        return "member"
    return "new" if q.category == "unseen" else "outside"


def outcome(q):
    if q.winner != "-":
        return "match" if q.outcome == "correct" else "unsafe"
    if group(q) == "tie":
        return "held"
    if q.reason == "unknown":
        return "miss" if group(q) == "member" else "reject"
    return q.reason


def summary(probes):
    cells = Counter()
    for q in probes:
        cells[group(q), outcome(q)] += 1
    return {
        "trials": sum(cells.values()),
        "correct": sum(
            n for (_, decision), n in cells.items() if decision in {"match", "reject"}
        ),
        "unsafe": sum(n for (_, decision), n in cells.items() if decision == "unsafe"),
        "decisions": {f"{k}/{d}": n for (k, d), n in sorted(cells.items())},
    }


def selected(replay):
    all_rows = list(replay.queries.values())
    one = replay.select()
    split = {}
    for key, batch in (("all", all_rows), ("primary", one)):
        split[key] = summary([q for q in batch if group(q) != "tie"])
        split[f"{key}/tie"] = summary([q for q in batch if group(q) == "tie"])
        turns = [q for q in batch if q.visit.condition.startswith("yaw-")]
        split[f"{key}/turn"] = summary(turns)
        for condition in sorted({q.visit.condition for q in batch}):
            split[f"{key}/{condition}"] = summary(
                [q for q in batch if q.visit.condition == condition]
            )
        for profile in replay.cameras:
            for distance in (1000, 2000):
                for hand in ("left", "right"):
                    split[f"{key}/{profile}/{distance}/{hand}"] = summary(
                        [
                            q
                            for q in turns
                            if (q.visit.profile, q.visit.mm) == (profile, distance)
                            and q.visit.condition.split("-")[1] == hand
                        ]
                    )
    return split


def turnover(before, after):
    check(before.registrations == after.registrations, "registration changed")
    check(before.rosters == after.rosters, "gallery changed")
    check(before.queries.keys() == after.queries.keys(), "attempts changed")
    changes = Counter()
    for key, q in after.queries.items():
        a, b = outcome(before.queries[key]), outcome(q)
        if a != b:
            changes[q.visit.condition, a, b] += 1
    return {"/".join(k): n for k, n in sorted(changes.items())}


def compare(first, repeat):
    check(first.registrations == repeat.registrations, "unstable capture")
    check(first.swaps == repeat.swaps, "unstable substitutions")
    check(first.paths == repeat.paths, "unstable routes")
    for left, right in (
        (first.candidate, repeat.candidate),
        (first.direct, repeat.direct),
    ):
        check(left.registrations == right.registrations, "unstable registration")
        check(left.rosters == right.rosters, "unstable gallery")
        check(left.queries == right.queries, "unstable decision or score")


def report(log, before=None, repeat=None):
    arm = log.candidate
    extra = log.extra.values()
    results = {
        "scope": "synthetic static identity comparison only",
        "study": arm.study,
        "cameras": arm.cameras,
        "enrollment": dict(Counter(x[-1] for x in log.registrations.values())),
        "rotation_frames": [sum(x.extracted for x in extra), len(extra)],
        "introduced_swaps": sum(n for n, _ in log.swaps.values()),
        "accepted_swaps": sum(mask.bit_count() for _, mask in log.swaps.values()),
        "used_rotations": sum(active for active, _ in log.paths.values()),
        "candidate": selected(arm),
        "direct": selected(log.direct),
        "repeat": False,
    }
    if log.mixtures is not None:
        results["mixed_controls"] = log.mixtures.report
    if before is not None:
        validate_orders(before)
        results["changes"] = turnover(before, arm)
        results["baseline"] = selected(before)
    if repeat is not None:
        compare(log, repeat)
        check(log.mixtures == repeat.mixtures, "different mixed tracks")
        results["repeat"] = True
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("--pair", choices=tuple(PAIRINGS))
    parser.add_argument("--baseline", type=Path)
    parser.add_argument("--repeat", type=Path)
    parser.add_argument("--require-mixtures", action="store_true")
    args = parser.parse_args()
    result = report(
        ArcLog(args.input, args.pair),
        Evidence(args.baseline, *scenario(args.pair)) if args.baseline else None,
        ArcLog(args.repeat, args.pair) if args.repeat else None,
    )
    if args.require_mixtures:
        check("mixed_controls" in result, "missing mixed study")
    print(json.dumps(result, indent=2, sort_keys=True))
    rates = result["candidate"]
    if (
        result["accepted_swaps"]
        or rates["all"]["unsafe"]
        or rates["all/tie"]["unsafe"]
        or ("mixed_controls" in result and result["mixed_controls"]["counts"]["unsafe"])
    ):
        raise SystemExit(2)
