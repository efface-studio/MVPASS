"""Aggregate exact matches, wrong selections and decoder latency without identifiers."""

import argparse
import csv
import json
import math
import statistics
from pathlib import Path


def summarize(cases, results, resolutions):
    buckets = {resolution: {} for resolution in resolutions}
    for fields in results:
        if len(fields) != 4:
            raise ValueError("invalid row")
        key, size, outcome, duration = fields
        if key not in cases or size not in buckets or key in buckets[size]:
            raise ValueError("unrecognized or duplicate frame")
        if outcome not in ("read", "none", "wrong") or (
            outcome == "read" and not cases[key]
        ):
            raise ValueError("inconsistent result")
        if not duration.isdecimal():
            raise ValueError("bad duration")
        buckets[size][key] = (outcome, int(duration))
    report = {}
    valid = [k for k in cases if cases[k]]
    reject = [k for k in cases if not cases[k]]
    for size, values in buckets.items():
        if values.keys() != cases.keys():
            raise ValueError("incomplete replay")
        latencies = sorted(micros / 1000 for _, micros in values.values())

        def pair(keys, values=values):
            return [sum(values[k][0] == "read" for k in keys), len(keys)]

        def by(position, pair=pair):
            kinds = sorted({key.split("-")[position] for key in valid})
            return {
                name: pair([key for key in valid if key.split("-")[position] == name])
                for name in kinds
            }

        report[size] = {
            "read": pair(valid),
            "wrong_on_valid": sum(values[k][0] == "wrong" for k in valid),
            "withheld": [sum(values[k][0] == "none" for k in reject), len(reject)],
            "scene": by(0),
            "width_at_1080p": by(1),
            "mean_ms": round(statistics.mean(latencies), 2),
            "p95_ms": round(latencies[math.ceil(len(latencies) * 0.95) - 1], 2),
            "max_ms": round(max(latencies), 2),
        }
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cases", type=Path)
    parser.add_argument("apple", type=Path)
    parser.add_argument("android", type=Path)
    parser.add_argument("windows", type=Path)
    args = parser.parse_args()
    with args.cases.open(encoding="ascii") as stream:
        rows = list(csv.reader(stream, delimiter="\t"))
    cases = {key: expected != "-" for key, expected in rows}
    if len(cases) != len(rows) or sum(cases.values()) != 210 or len(rows) != 240:
        raise ValueError("missing cases")
    metrics = {}
    for system in ("apple", "android", "windows"):
        widths = {
            "apple": ("old", "640", "1280", "1920"),
            "android": ("old", "640", "1280", "1920"),
            "windows": ("old", "1280", "1920"),
        }[system]
        with getattr(args, system).open(encoding="ascii") as stream:
            metrics[system] = summarize(
                cases, csv.reader(stream, delimiter="\t"), widths
            )
    print(json.dumps(metrics, indent=2))
    for system, by_size in metrics.items():
        for size, summary in by_size.items():
            if (system, size) != ("windows", "old") and (
                summary["wrong_on_valid"] or summary["withheld"] != [30, 30]
            ):
                raise SystemExit("unexpected QR selected")


if __name__ == "__main__":
    main()
