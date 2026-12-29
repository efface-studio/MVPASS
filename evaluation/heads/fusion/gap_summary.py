"""Measure an extra rejection-only gap without assigning a new identity."""

import argparse
import os
from collections import Counter, defaultdict
from math import isfinite
from pathlib import Path

from admission_summary import table
from admission_trace import check

STUDIES = ("core", "extended", "stress", "bands", "holdout", "blind", "third", "scale")


def comparison(query, row):
    _, _, _, _, members, verdict, choice, _ = query
    marker, status, peak, majority = row
    check(marker == "W", "missing gap")
    check((verdict == "match") == (choice != "-"), "bad winner")
    if verdict != "match":
        check((status, peak, majority) == ("unselected", "-", "-"), "no original winner")
        return status
    check(choice in members and len(choice) == 1, "winner outside gallery")
    if len(members) == 1:
        check((status, peak, majority) == ("single", "-", "-"), "invented competitor")
        return status
    low, high = float(peak), float(majority)
    check(isfinite(low) and isfinite(high) and low <= high and high >= 0.05, "invalid margin")
    check(status == ("narrow" if low < 0.05 else "preserved"), "margin classification")
    return status


def parse(frozen, replay):
    with replay.open(encoding="utf-8") as raw, frozen.open(encoding="utf-8") as source:
        output = defaultdict(Counter)
        for line in source:
            check(line.endswith("\n"), "partial baseline")
            previous = line.rstrip("\n").split("\t")
            seen = next(raw, "").rstrip("\n").split("\t")
            if previous[0] == "F":
                check(seen[:-1] == previous[:-1], "different frame")
            elif previous[0] == "Q":
                check(seen[0] == "D" and seen[1:5] == previous[1:5], "different comparison")
                check(next(raw, "") == line, "changed candidate")
                extra = next(raw, "")
                check(extra.endswith("\n"), "truncated diagnostics")
                result = comparison(previous, extra.rstrip("\n").split("\t"))
                output[previous[3]][result] += 1
            else:
                check(previous == seen, "different plan")
        check(output and next(raw, None) is None, "unpaired replay")
        return output


def rows(reference, results, studies):
    for study in studies:
        values = parse(reference / f"ap-{study}.tsv", results / f"{study}.tsv")
        for gallery, counts in sorted(values.items()):
            n = counts.total()
            match = n - counts["unselected"]
            yield (
                study,
                gallery,
                n,
                match,
                counts["single"],
                counts["preserved"],
                counts["narrow"],
                match - counts["narrow"],
            )


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for path in ("reference", "results", "destination"):
        parser.add_argument(path, type=Path)
    parser.add_argument("--study", choices=STUDIES, action="append")
    args = parser.parse_args()
    checked = list(rows(args.reference, args.results, args.study or STUDIES))
    table(
        args.destination.parent,
        args.destination.name,
        ["study", "source", "total", "matched", "single", "preserved", "narrow", "remaining"],
        checked,
    )
