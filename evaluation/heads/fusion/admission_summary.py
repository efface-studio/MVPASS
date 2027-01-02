"""Summarize verified synthetic enrollment traces without persisting templates."""

import argparse
import csv
import os
from collections import Counter, defaultdict
from itertools import chain
from math import ceil, sqrt
from pathlib import Path
from statistics import mean, median

from admission_trace import OUTCOMES, check, load, plan

HEADER = [
    "dataset",
    "mode",
    "scenario",
    "attempts",
    *(state.replace("-", "_") for state in OUTCOMES),
    "other",
    "progress_drop_attempts",
    "progress_zero_attempts",
    "median_ms",
    "p95_ms",
]


def aggregate(events):
    counts = Counter(row.state for row in events)
    times = sorted(row.elapsed for row in events if row.state == "registered")
    return [
        len(events),
        *(counts[s] for s in OUTCOMES),
        len(events) - sum(counts[s] for s in OUTCOMES),
        sum(row.drops > 0 for row in events),
        sum(row.clears > 0 for row in events),
        median(times) if times else "",
        times[ceil(0.95 * len(times)) - 1] if times else "",
    ]


def diagnose(pairs, left, right):
    """Describe overlap only. Never write to a gallery or authorize enrollment."""
    raw, paired, oval, balanced = pairs[left, right]
    length = sqrt(sum(pairs[left, left][1]) * sum(pairs[right, right][1]))
    check(length > 0, "empty reference")
    center = sum(paired) / length
    aligned = paired[::6]
    direct_minimum = min(median(raw[i : i + 5]) for i in range(0, 25, 5))
    support = [center, mean(aligned), mean(oval), mean(balanced)]
    evidence = list(chain(aligned, oval, balanced))
    if direct_minimum >= 0.363 and min(support) >= 0.85 and min(evidence) >= 0.75:
        result = "strong-overlap"
    elif max(support) < 0.75 and max(raw) < 0.75 and max(paired) < 0.75:
        result = "low-overlap"
    else:
        result = "ambiguous"
    return max(raw) >= 0.363, result


def matrix_counts(dataset, pairs):
    # Exclude self-comparisons. Different distances of the same synthetic
    # identity are the positive controls, never an exact replay of itself.
    labels = plan(dataset)
    counts = Counter()
    for left, right in pairs:
        if left == right:
            continue
        x, a = labels[left]
        y, b = labels[right]
        direct, support = diagnose(pairs, left, right)
        counts[
            "same" if a == b else "different", "same" if x == y else "cross", direct, support
        ] += 1
    return counts


def summarize(traces):
    totals = defaultdict(list)
    by_range = defaultdict(list)
    material = {}
    data = {}
    for mode, path in traces:
        events, pairs = load(path)
        dataset = events[0].dataset
        lookup = plan(dataset)
        for row in events:
            key = (dataset, mode, row.source, row.key)
            check(key not in data, "duplicate input")
            data[key] = row
            totals[dataset, mode, row.scenario].append(row)
            mm = lookup[row.key][0]
            by_range[dataset, mode, row.scenario, mm].append(row)
        if pairs:
            material[dataset, mode] = matrix_counts(dataset, pairs)
    return totals, by_range, material


def table(destination, name, header, rows):
    with (destination / name).open("x", newline="", encoding="utf-8") as output:
        writer = csv.writer(output, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


def write(destination, traces):
    totals, distances, evidence = summarize(traces)
    destination.mkdir(mode=0o700, parents=True, exist_ok=False)
    matrix = []
    for (dataset, mode), counts in sorted(evidence.items()):
        matrix.extend((dataset, mode, *k, n) for k, n in sorted(counts.items()))
    table(
        destination,
        "summary.csv",
        HEADER,
        ((*key, *aggregate(events)) for key, events in sorted(totals.items())),
    )
    table(
        destination,
        "distances.csv",
        [*HEADER[:3], "mm", *HEADER[3:]],
        ((*key, *aggregate(events)) for key, events in sorted(distances.items())),
    )
    table(
        destination,
        "overlap.csv",
        ["dataset", "mode", "identity", "distance", "direct_peak", "support", "pairs"],
        matrix,
    )
    table(
        destination,
        "unfinished.csv",
        [
            "dataset",
            "mode",
            "scenario",
            "mm",
            "visit",
            "front",
            "left",
            "right",
            "up",
            "down",
            "hint",
        ],
        (
            (*key, row.key, *row.samples, row.hint)
            for key, events in sorted(distances.items())
            for row in events
            if row.state == "unfinished"
        ),
    )


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("destination", type=Path)
    parser.add_argument(
        "--trace", nargs=2, action="append", required=True, metavar=("MODE", "FILE")
    )
    options = parser.parse_args()
    write(options.destination, [(mode, Path(file)) for mode, file in options.trace])
