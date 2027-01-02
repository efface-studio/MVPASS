"""Count fixed-duration captures without selecting between clocks or instructions."""

import argparse
import os
from collections import defaultdict
from pathlib import Path

from admission_summary import aggregate, table
from admission_trace import check, load, plan
from front_intervals import observations
from rate_replay import MODES

COUNTS = [
    "attempts",
    "within_5s",
    "completed",
    "continuous_within_5s",
    "continuous_completed",
    "unfinished",
    "other_outcomes",
    "drops",
    "resets",
    "missing_front",
    "missing_left",
    "missing_right",
    "missing_up",
    "missing_down",
    "median_ms",
    "p95_ms",
]


def stats(records):
    completed = [e for e, _ in records if e.state == "registered"]
    valid = [e for e, continuous in records if continuous and e.state == "registered"]
    unfinished = [e for e, _ in records if e.state == "unfinished"]
    events = [e for e, _ in records]
    return [
        len(records),
        sum(e.elapsed <= 5000 for e in completed),
        len(completed),
        sum(e.elapsed <= 5000 for e in valid),
        len(valid),
        len(unfinished),
        len(events) - len(completed) - len(unfinished),
        sum(e.drops > 0 for e in events),
        sum(e.clears > 0 for e in events),
        *(sum(e.samples[i] < 3 for e in unfinished) for i in range(5)),
        *aggregate(events)[-2:],
    ]


def trials(folder, fps):
    dataset = {15: "far-fhd", 30: "rate-fhd"}[fps]
    schedule = plan(dataset)
    for mode in MODES:
        path = folder / f"{mode}.tsv"
        events, _ = load(path)
        scenario = ("negative-" if mode in ("plane", "absent", "rgb") else "light-") + mode
        for event, clock, (key, (mm, _)) in zip(
            events, observations(path), schedule.items(), strict=True
        ):
            expected = dataset, scenario, key
            check(
                clock[:3] == expected == (event.dataset, event.source, event.key),
                "wrong camera, condition or clip order",
            )
            yield mm, scenario, (event, clock[-2] == "continuous")


def write(folder, runs):
    by_condition = defaultdict(list)
    negative = defaultdict(list)
    total = defaultdict(list)
    input_roots = set()
    names = set()
    for label, slow, dense in runs:
        check(label not in names, "repeated arm")
        names.add(label)
        for fps, path in ((15, slow), (30, dense)):
            root = Path(path).resolve(strict=True)
            check(root not in input_roots, "reused control")
            input_roots.add(root)
            for mm, condition, measurement in trials(root, fps):
                group = label, fps, mm
                if condition.startswith("negative-"):
                    negative[*group, condition].append(measurement)
                else:
                    by_condition[*group, condition].append(measurement)
                    total[group].append(measurement)
    keys = ["arm", "fps", "mm"]
    folder.mkdir(mode=0o700, exist_ok=True)
    for filename, labels, data in (
        ("summary.csv", keys, total),
        ("observations.csv", [*keys, "scenario"], by_condition),
        ("negative.csv", [*keys, "scenario"], negative),
    ):
        table(folder, filename, [*labels, *COUNTS], ((*k, *stats(v)) for k, v in data.items()))


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--arm", action="append", required=True, nargs=3, metavar=("MODE", "SLOW", "DENSE")
    )
    options = parser.parse_args()
    write(options.output, options.arm)
