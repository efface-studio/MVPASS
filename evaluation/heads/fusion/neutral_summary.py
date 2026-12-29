"""Compare one causal 30 Hz enrollment with two unchanged sampling controls."""

import argparse
import os
from collections import Counter
from pathlib import Path

from admission_summary import table
from admission_trace import check, counts, load, plan
from rate_replay import MODES


def same_inputs(previous, current):
    """The replay executable may change. Every input and its order must match."""
    a, b = (p.read_text(encoding="ascii").splitlines() for p in (previous, current))
    visits = plan("rate-fhd")
    check(len(a) == len(b) == len(visits) + 1, "clip count")
    hashes = []
    for item in (a, b):
        marker, camera, runner = item[0].split("\t")
        check(marker == "input", "camera receipts")
        hashes.extend((camera, runner))
    check(hashes[0] == hashes[2] and a[1:] == b[1:], "changed inputs")
    for (key, (mm, who)), line in zip(visits.items(), a[1:], strict=True):
        visit, distance, person, signature = line.split("\t")
        check((visit, int(distance), person) == (key, mm, who), "wrong camera sort")
        hashes.append(signature)
    check(
        all(len(v) == 64 and set(v) <= set("0123456789abcdef") for v in hashes), "invalid signature"
    )


def holds(path):
    """After load() validates frame order, check that a veto never fills a slot."""
    withheld = Counter()
    earlier = (0,) * 5
    pending = False
    for line in path.read_text(encoding="utf-8").splitlines():
        row = line.split("\t")
        if row[0] == "T":
            pending = row[9] == "neutral-window"
        elif row[0] == "D":
            now = counts(row[4])
            if pending:
                check(earlier == now and now[0] < 3, "veto changed progress")
                withheld[row[2][:5]] += 1
                pending = False
            earlier = now
        elif row[0] == "E":
            earlier = (0,) * 5
    return withheld


def outcomes(root, candidate):
    same_inputs(root / "rate/proof.tsv", candidate / "proof.tsv")
    for mode in MODES:
        source = ("negative-" if mode in ("plane", "absent", "rgb") else "light-") + mode
        groups = []
        for path, dataset in (
            (root, "far-fhd"),
            (root / "rate", "rate-fhd"),
            (candidate, "rate-fhd"),
        ):
            events, _ = load(path / f"{mode}.tsv")
            check(all(e.dataset == dataset and e.source == source for e in events), "wrong arm")
            groups.append({event.key: event for event in events})
        discarded = holds(candidate / f"{mode}.tsv")
        for key, (mm, _) in plan("rate-fhd").items():
            before, dense, current = (group[key] for group in groups)
            yield (
                mm,
                source,
                key,
                before.state,
                dense.state,
                current.state,
                current.elapsed,
                int(current.state == "registered" and current.elapsed <= 5000),
                discarded[key],
                current.drops,
                current.clears,
            )


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for option in ("previous", "candidate", "destination"):
        parser.add_argument(option, type=Path)
    args = parser.parse_args()
    records = list(outcomes(args.previous, args.candidate))
    table(
        args.destination.parent,
        args.destination.name,
        [
            "mm",
            "scenario",
            "visit",
            "control15",
            "control30",
            "candidate30",
            "elapsed_ms",
            "registered_5s",
            "front_vetoes",
            "drops",
            "clears",
        ],
        records,
    )
