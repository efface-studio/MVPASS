"""Compare Windows readers on repeated, unissued QR fixtures. No payloads in results."""

import argparse
import csv
import json
import math
from collections import Counter
from pathlib import Path
from statistics import mean


def read_cases(path):
    with path.open(encoding="ascii") as file:
        rows = list(csv.reader(file, delimiter="\t"))
    cases = {key: code != "-" for key, code in rows}
    warped = [
        key for key, expected in cases.items() if key.startswith("warp-") and expected
    ]
    if (
        len(rows) != 240
        or len(cases) != 240
        or sum(cases.values()) != 210
        or len(warped) != 30
    ):
        raise ValueError("unexpected static workload")
    return cases


def read_sequence(cases, stream, width):
    first = {}
    timings = []
    for key, valid in cases.items():
        pending = False
        first[key] = None
        for frame in range(4):
            row = next(stream, [])
            if len(row) != 5:
                raise ValueError("incomplete sequence")
            label, size, raw, micros, confirmed = row
            if (
                label != f"{key}-{frame}"
                or size != width
                or not micros.isdecimal()
                or raw not in ("read", "none")
                or (not valid and raw != "none")
            ):
                raise ValueError("unexpected frame, selection or duration")
            # All four frames repeat one payload at intervals below 500 ms.
            match = pending and raw == "read"
            if confirmed != ("read" if match else "none"):
                raise ValueError("confirmation does not match consecutive reads")
            pending = raw == "read" and not match
            if match and first[key] is None:
                first[key] = frame + 1
            timings.append(int(micros) / 1000)
    timings.sort()
    return first, {
        "n": len(timings),
        "mean_ms": round(mean(timings), 2),
        "p95_ms": round(timings[math.ceil(0.95 * len(timings)) - 1], 2),
        "max_ms": round(timings[-1], 2),
    }


def compare(cases, before, after):
    result = {}
    for width in ("1280", "1920"):
        a, old = read_sequence(cases, before, width)
        b, new = read_sequence(cases, after, width)

        def summary(keys, a=a, b=b):
            frames = Counter(b[key] for key in keys)
            return {
                "trials": len(keys),
                "before": sum(a[k] is not None for k in keys),
                "after": sum(b[k] is not None for k in keys),
                "lost": sum(a[k] is not None and b[k] is None for k in keys),
                "later": sum(
                    a[k] is not None and b[k] is not None and b[k] > a[k] for k in keys
                ),
                "after_first_at": {str(i): frames[i] for i in (2, 3, 4)},
            }

        ordinary = [
            k for k, valid in cases.items() if valid and not k.startswith("warp-")
        ]
        warp = [k for k, valid in cases.items() if valid and k.startswith("warp-")]
        result[width] = {
            "ordinary": summary(ordinary),
            "warped": summary(warp),
            "rejected": len(cases) - sum(cases.values()),
            "before_frame": old,
            "after_frame": new,
        }

    if next(before, None) is not None or next(after, None) is not None:
        raise ValueError("extra frames")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("cases", "before", "after"):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    with (
        args.before.open(encoding="ascii") as old,
        args.after.open(encoding="ascii") as new,
    ):
        results = compare(
            read_cases(args.cases),
            csv.reader(old, delimiter="\t"),
            csv.reader(new, delimiter="\t"),
        )
    print(json.dumps(results, indent=2))
    if any(t[k]["lost"] for t in results.values() for k in ("ordinary", "warped")):
        raise SystemExit("a previously readable QR was lost")
