"""Compare the unchanged synthetic motion gallery with native scan vetoes."""

import argparse
import os
from collections import Counter
from pathlib import Path

from admission_summary import table
from admission_trace import check
from campaign import SESSIONS
from compare_safety import motion_counts, read_motion, safety_status
from front_signal import LEVELS


def inspect_steps(details, selected):
    available = 0
    labels = Counter()
    for step in details:
        parts = step.split("|raw=")
        check(len(parts) == 2 and parts[1] in LEVELS, "missing scan evidence")
        depth, native = parts
        labels[native] += 1
        if native in ("flat", "sparse", "format"):
            check(depth in ("-", native), "native scan rejection changed")
        if depth in ("flat", "format"):
            available = 0
        elif depth == "relief":
            available += 1
    check(not selected or available >= 3, "three depth observations required")
    return labels


def inspect(control, study):
    for a, b in zip(control, study, strict=True):
        check(
            (a.visit_id, a.source, a.mode, a.before) == (b.visit_id, b.source, b.mode, b.before),
            "gallery or input changed",
        )
        if a.visit.mode == "enroll":
            if a.mode != "rgb":
                check(
                    (a.result, a.elapsed, a.after) == (b.result, b.elapsed, b.after),
                    "scan study changed enrollment",
                )
            continue
        counts = inspect_steps(
            (step.detail for step in b.history), b.mode != "rgb" and b.winner != "-"
        )
        yield (
            a.source,
            a.visit_id,
            a.visit.mm,
            a.query().category,
            safety_status(a.query()),
            safety_status(b.query()),
            len(b.history),
            counts["flat"],
            counts["sparse"],
            counts["format"],
        )


def report(before, after, output):
    rows, totals = [], []
    for name in sorted(k for k in SESSIONS if k.startswith("ap-")):
        a, b = (read_motion(root / f"{name}.tsv", name) for root in (before, after))
        rows.extend((name, *entry) for entry in inspect(a, b))
        for group, clips in (("control", a), ("veto", b)):
            counts, _ = motion_counts(clips)
            totals.append({"session": name, "group": group, **counts})
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    header = list(totals[0])
    table(output, "motion.csv", header, ([item[k] for k in header] for item in totals))
    table(
        output,
        "visits.csv",
        [
            "session",
            "gallery",
            "visit",
            "mm",
            "group",
            "before",
            "after",
            "frames",
            "raw_flat",
            "raw_sparse",
            "raw_format",
        ],
        rows,
    )


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for item in ("before", "after", "output"):
        parser.add_argument(item, type=Path)
    args = parser.parse_args()
    report(args.before, args.after, args.output)
