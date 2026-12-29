"""Measure an auxiliary extraction veto on identical, ordered device-event logs."""

import argparse
import os
from math import isfinite
from pathlib import Path

from metrics import summary

from admission_summary import table
from admission_trace import check, load
from neutral_summary import holds


def compare(before, after):
    a, _ = load(before)
    b, _ = load(after)
    check(a == b, "different capture results")
    dataset = a[0].dataset
    check(a[0].source != "negative-rgb", "random prompts are separate controls")
    check(holds(before) == holds(after), "different vetoes")
    cost = {"all": [], "withheld": [], "remaining": []}
    with before.open(encoding="utf-8") as left, after.open(encoding="utf-8") as right:
        for original, candidate in zip(left, right, strict=True):
            x = original.rstrip("\n").split("\t")
            y = candidate.rstrip("\n").split("\t")
            if x[0] != "T":
                check(x == y, "different samples")
                continue
            check(x[:-1] == y[:-1], "different observation")
            values = float(x[-1]), float(y[-1])
            check(all(isfinite(v) and v >= 0 for v in values), "bad duration")
            cost["all"].append(values)
            group = "withheld" if x[9] == "neutral-window" else "remaining"
            cost[group].append(values)
    budget = 1000 / (30 if dataset.startswith("rate-") else 15)
    for group, timings in cost.items():
        for i, mode in enumerate(("full", "veto")):
            values = [pair[i] for pair in timings]
            stats = summary(values)
            yield (
                dataset,
                a[0].source,
                group,
                mode,
                stats["n"],
                stats["mean"],
                stats["p95"],
                sum(v > budget for v in values),
            )


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--compare", type=Path, nargs=2, action="append", required=True)
    options = parser.parse_args()
    results = [row for pair in options.compare for row in compare(*pair)]
    table(
        options.output.parent,
        options.output.name,
        ["dataset", "scenario", "frames", "mode", "n", "mean_ms", "p95_ms", "over_interval"],
        results,
    )
