"""Convert the two public-input TrialCompareTest runs into aggregate, reviewable CSV."""

import argparse
import csv
import math
from pathlib import Path

HEADER = (
    "method",
    "fixture",
    "width",
    "height",
    "face_width",
    "subjects",
    "frames",
    "selected",
    "multi_detected",
    "features",
    "similar_to_first",
    "front_candidates",
    "rejected",
    "mean_ms",
    "p95_ms",
)
FIXTURES = {"portrait.jpg", "check-in.webp"}


def read(source: Path, modes: set[str]):
    text = source.read_text(encoding="utf-8")
    if "OK (1 test)" not in text or "FAILURES" in text:
        raise ValueError("Expected a successful, isolated TrialCompareTest")
    rows = {}
    for line in text.splitlines():
        if not line.startswith("EVIDENCE ") or "," not in line:
            continue
        data = line.removeprefix("EVIDENCE ").split(",")
        if data[0] not in modes:
            continue
        method, name = data[:2]
        if len(data) != len(HEADER) or name not in FIXTURES:
            raise ValueError("Invalid benchmark input")
        w, h, span, subjects, n, selected, crowd, features, same, ready, reject = (
            int(value) for value in data[2:-2]
        )
        timing = [float(value) for value in data[-2:]]
        if not (
            min(w, h, span) > 0
            and 1 <= subjects <= 3
            and 3 <= n <= 120
            and 0 <= crowd <= n
            and 0 <= same <= features <= selected <= n
            and 0 <= ready <= selected
            and 0 <= reject <= selected - features
            and all(math.isfinite(ms) and ms > 0 for ms in timing)
        ):
            raise ValueError("Invalid benchmark counters")
        key = method, name, w, h, span, subjects
        if key in rows:
            raise ValueError("Duplicate run for a scene")
        rows[key] = [*key, n, selected, crowd, features, same, ready, reject, *timing]
    scenes = {key[1:] for key in rows}
    if len(scenes) != 12 or len(rows) != len(modes) * len(scenes):
        raise ValueError("Incomplete comparison")
    return rows, scenes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bitmap", type=Path)
    parser.add_argument("yuv", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    reference, cases = read(args.bitmap, {"MLKIT", "CROP", "FULL"})
    camera, more = read(args.yuv, {"SENSOR", "REDUCED"})
    rows = reference | camera
    if cases != more or len({row[6] for row in rows.values()}) != 1:
        raise ValueError("Trials must use corresponding inputs and frame counts")
    with args.output.open("x", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(HEADER)
        for scene in sorted(cases):
            for method in ("MLKIT", "FULL", "CROP", "SENSOR", "REDUCED"):
                writer.writerow(rows[(method, *scene)])


if __name__ == "__main__":
    main()
