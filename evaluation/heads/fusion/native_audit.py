"""Pair original sensor decisions with the five real capture counters."""

import argparse
import os
from collections import Counter
from pathlib import Path

from admission_summary import table
from admission_trace import check, counts, load, plan
from front_signal import LEVELS, read
from rate_replay import MODES


def frame_decisions(lines, calibration):
    """Call after load() verifies the T/D/E pairing and source order."""
    old = (0,) * 5
    seen = set()
    for line in lines:
        parts = line.split("\t")
        if parts[0] == "T":
            _, dataset, tag, channel, scenario, ms, faces, _, _, detail, _, _ = parts
            label = detail.split("|raw=")
            check(len(label) == 2 and label[1] in LEVELS, "native evidence")
            raw = label[1]
            key = tag[:5]
            if channel == "mesh" and int(ms) <= 800:
                item = key, scenario.removeprefix("light-"), int(ms)
                check(item not in seen and item in calibration, "unexpected observation")
                check(calibration[item][:2] == (faces, raw), "different native surface")
                seen.add(item)
        elif parts[0] == "D":
            now = counts(parts[4])
            advanced = any(a < b for a, b in zip(old, now, strict=True))
            # A small-span sample retains the original narrow movement
            # challenge. Never count it as a flat observation or a match.
            if raw in {"flat", "sparse", "format"}:
                check(not advanced, "credited rejected surface")
            yield dataset, scenario, key, raw, int(advanced)
            old = now
        elif parts[0] == "E":
            old = (0,) * 5
    check(seen == calibration.keys(), "missing native observations")


def summarize(folder, signals, fps):
    dataset = {15: "far-fhd", 30: "rate-fhd"}[fps]
    lookup = plan(dataset)
    front = read(signals / f"{fps}.tsv", fps)
    totals, advances = Counter(), Counter()
    for mode in MODES:
        path = folder / f"{mode}.tsv"
        events, _ = load(path)
        scenario = ("negative-" if mode in ("plane", "absent", "rgb") else "light-") + mode
        check(
            all(event.dataset == dataset and event.source == scenario for event in events),
            "unexpected trial",
        )
        expected = {k: v for k, v in front.items() if k[1] == mode}
        with path.open(encoding="utf8") as content:
            for _, source, key, raw, progress in frame_decisions(content, expected):
                group = fps, lookup[key][0], source, raw
                totals[group] += 1
                advances[group] += progress
    return [(*k, n, advances[k]) for k, n in sorted(totals.items())]


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("fps", type=int, choices=[15, 30])
    for name in ("captures", "signals", "out"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    table(
        args.out.parent,
        args.out.name,
        ["fps", "mm", "scenario", "raw", "observations", "progress"],
        summarize(args.captures, args.signals, args.fps),
    )
