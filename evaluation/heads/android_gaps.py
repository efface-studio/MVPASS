"""Attribute missing Android observations once per visit, then count its roster replays."""

import argparse
import json
from collections import Counter, defaultdict
from dataclasses import replace
from pathlib import Path

from arc_audit import summary
from arc_log import ArcLog
from oblique import PAIRINGS
from observations import check


def gaps(replay):
    causes = defaultdict(Counter)
    groups = defaultdict(Counter)
    breakdown = defaultdict(Counter)
    totals = Counter()
    for (dataset, key), visit in replay.plan.items():
        if visit.mode != "probe" or not visit.condition.startswith("yaw-"):
            continue
        frames = [replay.frames[dataset, f"{key}_{i:04}"] for i in range(3)]
        check(
            all((f.phase == "ok") == f.extracted for f in frames),
            "inconsistent Android phase",
        )
        missed = [f.phase for f in frames if not f.extracted]
        outcomes = [replay.queries[dataset, key, name] for name in replay.rosters]
        check(
            outcomes
            and all((q.reason == "incomplete") == bool(missed) for q in outcomes),
            "mismatch between observation and completions",
        )
        # A two-frame failure is one incomplete visit. If phases differ, count
        # the entire combination once instead of attributing it to each cause.
        counts = Counter(
            visits=1,
            frames=len(frames),
            detected=sum(f.faces > 0 for f in frames),
            failed_frames=len(missed),
            incomplete_visits=int(bool(missed)),
            queries=len(outcomes),
            incomplete_queries=len(outcomes) if missed else 0,
        )
        totals.update(counts)
        slot = f"{visit.profile}/{visit.mm}/{visit.condition}"
        groups[slot].update(counts)
        if missed:
            cause = "+".join(sorted(set(missed)))
            causes[cause].update(counts)
            breakdown[f"{slot}/{cause}"].update(counts)

    check(totals["visits"] > 0, "no yaw visits")
    return {
        "total": totals,
        "affected": causes,
        "conditions": groups,
        "affected_by_condition": breakdown,
    }


def recovery(before, after):
    """Check every previous success before attributing any gain to a new observation."""
    check(before.plan == after.plan, "visit schedule changed")
    check(before.registrations == after.registrations, "registrations changed")
    check(before.rosters == after.rosters, "gallery changed")
    check(before.queries.keys() == after.queries.keys(), "query schedule changed")
    check(before.frames.keys() == after.frames.keys(), "frame schedule changed")
    recovered = Counter()
    visits = set()
    for key, old in before.frames.items():
        new = after.frames[key]
        if old.extracted or old.visit.mode == "reference":
            check(old == replace(new, ms=old.ms), "previously measured frame changed")
        elif new.extracted:
            check(
                old.phase in {"geometry:length", "geometry:shape", "geometry:mesh"},
                "unexpected retry phase",
            )
            check(
                old.faces == new.faces == 1
                and old.width == new.width
                and old.center == new.center,
                "foreground changed",
            )
            recovered[old.phase] += 1
            visits.add((key[0], key[1][:5]))

    unchanged = 0
    resumed = []
    missing = 0
    for key, old in before.queries.items():
        new = after.queries[key]
        if old.reason != "incomplete":
            check(old == new, "previously complete query changed")
            unchanged += 1
        elif new.reason == "incomplete":
            missing += 1
        else:
            check(key[:2] in visits, "query resumed without new evidence")
            resumed.append(new)
    return {
        "recovered_frames": recovered,
        "unchanged_queries": unchanged,
        "remaining_incomplete": missing,
        "resumed_queries": summary(resumed),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("log", type=Path)
    parser.add_argument("--pair", choices=tuple(PAIRINGS))
    parser.add_argument("--before", type=Path, help="prior arc log on the same inputs")
    args = parser.parse_args()
    log = ArcLog(args.log, args.pair)
    result = gaps(log.candidate)
    if args.before:
        previous = ArcLog(args.before, args.pair)
        check(log.swaps == previous.swaps, "registration swaps changed")
        check(log.registrations == previous.registrations, "rotation banks changed")
        result["recovery"] = recovery(previous.candidate, log.candidate)
        result["direct_recovery"] = recovery(previous.direct, log.direct)
    print(json.dumps(result, indent=2, sort_keys=True))
