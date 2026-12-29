"""Check frontal observation timing separately from nominal capture completion."""

import argparse
import os
from itertools import pairwise
from pathlib import Path

from admission_summary import table
from admission_trace import check, counts, load, plan


def window(times, progress_fell):
    """Mirror AdmissionEvidence.Sample timing, without claiming an identity check."""
    if progress_fell:
        return "interrupted"
    if len(times) != 3:
        return "incomplete"
    if times[2] - times[0] > 1200 or any(not 1 <= b - a <= 550 for a, b in pairwise(times)):
        return "discontinuous"
    return "continuous"


def observations(path):
    events, _ = load(path)
    confirmed = iter(events)
    times = []
    front = 0
    tick = None
    for line in path.read_text(encoding="utf-8").splitlines():
        row = line.split("\t")
        if row[0] == "T":
            tick = int(row[5])
        elif row[0] == "D":
            accepted = counts(row[4])[0]
            if accepted > front:
                times.append(tick)
            front = accepted
        elif row[0] == "E":
            event = next(confirmed)
            check(event.key == row[2] and event.source == row[3], "different capture")
            check(event.samples[0] == front, "unpaired front count")
            result = window(times, event.drops > 0)
            marks = (times + [""] * 3)[:3] if event.drops == 0 else [""] * 3
            yield (
                event.dataset,
                event.source,
                event.key,
                plan(event.dataset)[event.key][0],
                event.state,
                *marks,
                result,
                int(event.state == "registered" and result == "continuous"),
            )
            times = []
            front = 0
    check(next(confirmed, None) is None, "missing capture")


def export(output, paths):
    rows = [row for path in paths for row in observations(path)]
    check(len({row[:3] for row in rows}) == len(rows), "repeated trial")
    table(
        output.parent,
        output.name,
        [
            "dataset",
            "scenario",
            "visit",
            "mm",
            "capture",
            "ms1",
            "ms2",
            "ms3",
            "timing",
            "completed_and_continuous",
        ],
        rows,
    )


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("traces", nargs="+", type=Path)
    options = parser.parse_args()
    export(options.output, options.traces)
