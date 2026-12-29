"""Attribute missing Android observations once per visit, then count its roster replays."""

import argparse
import json
from collections import Counter, defaultdict
from pathlib import Path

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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("log", type=Path)
    parser.add_argument("--pair", choices=tuple(PAIRINGS))
    args = parser.parse_args()
    log = ArcLog(args.log, args.pair)
    print(json.dumps(gaps(log.candidate), indent=2, sort_keys=True))
