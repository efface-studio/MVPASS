"""Post-capture diagnostics using scored pairs only. Never a gallery writer."""

import argparse
import csv
import os
from collections import Counter

from admission_summary import diagnose
from admission_trace import load, plan


def compare(probe, keys, pairs):
    """No known subject, range or visit order enters the similarity decision."""
    if (probe, probe) not in pairs:
        return "incomplete", None
    overlaps = []
    for key in keys:
        states = [diagnose(pairs, a, b)[1] for a, b in ((key, probe), (probe, key))]
        if states[0] != states[1] or states[0] == "ambiguous":
            return "ambiguous", None
        if states[0] == "strong-overlap":
            overlaps.append(key)
    if len(overlaps) > 1:
        return "ambiguous", None
    return ("strong-overlap", overlaps[0]) if overlaps else ("low-overlap", None)


def replay(dataset, pairs):
    # Deliberately separate from the real ordered registration attempts.
    # An independent capture passed all five poses before this audit starts.
    labels = plan(dataset)
    for descending in (False, True):
        for mm in sorted({d for d, _ in labels.values()}):
            queue = [key for key, (distance, _) in labels.items() if distance == mm]
            queue.sort(key=lambda key: labels[key][1], reverse=descending)
            active = []
            result = Counter()
            for key in queue:
                outcome, _ = compare(key, active, pairs)
                result["new", outcome] += 1
                if outcome == "low-overlap":
                    active.append(key)
            for key in active:
                other = next(k for k in labels if k != key and labels[k][1] == labels[key][1])
                for scenario, probe in (("same", key), ("other-distance", other)):
                    status, selected = compare(probe, active, pairs)
                    if selected is not None and selected != key:
                        status = "wrong-overlap"
                    result[scenario, status] += 1
            for scenario in ("new", "same", "other-distance"):
                states = [
                    result[scenario, name]
                    for name in (
                        "low-overlap",
                        "strong-overlap",
                        "ambiguous",
                        "incomplete",
                        "wrong-overlap",
                    )
                ]
                yield (
                    dataset,
                    mm,
                    "descending" if descending else "ascending",
                    scenario,
                    sum(states),
                    *states,
                )


def report(path, traces):
    rows = []
    seen = set()
    for trace in traces:
        events, pairs = load(trace)
        dataset = events[0].dataset
        if dataset in seen or not pairs:
            raise ValueError("expected one complete enrollment study per dataset")
        seen.add(dataset)
        rows.extend(replay(dataset, pairs))
    with path.open("x", newline="", encoding="utf-8") as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(
            [
                "dataset",
                "mm",
                "order",
                "scenario",
                "attempts",
                "low_overlap",
                "strong_overlap",
                "ambiguous",
                "incomplete",
                "wrong_overlap",
            ]
        )
        writer.writerows(rows)


if __name__ == "__main__":
    from pathlib import Path

    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("traces", nargs="+", type=Path)
    options = parser.parse_args()
    report(options.output, options.traces)
