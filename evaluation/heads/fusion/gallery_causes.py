"""Explain the unmodified matcher's first conflict on each timed gallery."""

import argparse
import os
from collections import defaultdict
from math import isfinite
from pathlib import Path

from admission_summary import table
from admission_trace import check
from gallery_summary import ATTEMPTS, VISITORS, load_gallery

CAUSES = ("unconfirmed-peak", "several-majorities", "raw-margin")
NEGATIVE = ("unknown", "ambiguous", "changed", "incomplete", "unfinished", "inconsistent")


def partition(path):
    events = []
    queries = {}
    details = {}
    for row in path.read_text(encoding="utf-8").splitlines():
        c = row.split("\t")
        if c[0] == "H":
            _, key, source, *fields = c
            check((source, key) not in details, "duplicate reason")
            details[source, key] = fields
            continue
        events.append(c[:-1] if c[0] == "T" else c)
        if c[0] == "Q":
            _, _, key, _, person, source, members, method, state, selection, _ = c
            queries[source, key, method] = (person, members, state, selection)
    return events, queries, details


def classify(row, size, raw, region, winner):
    cause, p, m, support, singles, gap, median = row
    p, m, support, singles = map(int, (p, m, support, singles))
    check(0 <= m <= p <= size and 0 <= singles <= support <= size, "bad support count")
    if raw == "ambiguous":
        check(cause in CAUSES, "missing reason")
        if cause == "several-majorities":
            check(m >= 2, "multiple majorities")
        elif cause == "unconfirmed-peak":
            check(p > m, "unsupported peak")
        else:
            check(p == m == 1, "margin conflict")
    else:
        check(raw == cause and p == m == 0, "unexpected raw reason")
    if winner == "-":
        check(gap == median == "-" and region in NEGATIVE, "unexpected competitor")
        return cause, support, singles, None, None
    check(region == "match" and support == singles == 1, "unconfirmed selection")
    low, high = float(gap), float(median)
    check(isfinite(low) and isfinite(high) and low <= high and high >= 0.05, "invalid gap")
    return cause, support, singles, low, high


def inspect(reference, repeat, causes):
    groups, *_ = load_gallery(reference)
    events, queries, _ = partition(reference)
    replica, _, _ = partition(repeat)
    observed, _, reasons = partition(causes)
    check(replica == events and observed == events, "different admission or scan")
    check(len(reasons) == len(groups) * len(VISITORS) * 4, "missing reasons")
    counts = defaultdict(list)
    for (source, key), row in reasons.items():
        person, members, raw, _ = queries[source, key, "direct"]
        _, _, region, selection = queries[source, key, "region"]
        _, _, review, _ = queries[source, key, "review"]
        cause, pooled, singles, gap, majority = classify(row, len(members), raw, region, selection)
        cohort = "member" if person in members else "held" if person in ATTEMPTS else "external"
        counts[source, cohort, cause, region, review, pooled, singles].append((gap, majority))
    return counts


def summarize(reference, repeat, causes, output):
    counts = inspect(reference, repeat, causes)

    def rows():
        for key, values in sorted(counts.items()):
            peaks = [p for p, _ in values if p is not None]
            medians = [m for _, m in values if m is not None]
            # The trace stores five decimals. Avoid certifying a close
            # boundary from rounded text; native W rows report exact gaps.
            safe = sum(p > 0.05 for p in peaks)
            yield (*key, len(values), min(peaks, default=""), min(medians, default=""), safe)

    table(
        output.parent,
        output.name,
        [
            "source",
            "cohort",
            "direct_cause",
            "region",
            "review",
            "pooled",
            "single",
            "total",
            "minimum_peak_gap",
            "minimum_majority_gap",
            "peak_gap_above_0.05",
        ],
        rows(),
    )


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for field in ("reference", "repeat", "causes", "output"):
        parser.add_argument(field, type=Path)
    summarize(**vars(parser.parse_args()))
