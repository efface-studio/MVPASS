"""Isolate the first 800 ms. Do not create a template or infer an identity."""

import argparse
import hashlib
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from admission_summary import table
from admission_trace import check, plan
from range_replay import verify, visits
from rate_replay import MODES, prepare_clip

LIGHTS = MODES[:5]
LEVELS = {"relief", "subtle", "uncertain", "sparse", "tooSmall", "flat", "format", "missing"}


def read(path, fps):
    data = {}
    dataset = "rate-fhd" if fps == 30 else "far-fhd"
    for line in path.read_text(encoding="utf8").splitlines():
        kind, name, tag, mode, ms, faces, raw, aligned, verdict = line.split("\t")
        key, step = tag.split("_")
        identity = key, mode, int(ms)
        check(kind == "L" and name == dataset and identity not in data, "signal order")
        check({raw, aligned, verdict} <= LEVELS and int(faces) >= 0, "signal type")
        check(int(ms) == round(int(step) * 1000 / fps), "signal time")
        data[identity] = (faces, raw, aligned, verdict)
    expected = {
        (key, mode, round(step * 1000 / fps))
        for key in plan(dataset)
        for mode in LIGHTS
        for step in range(4 * fps // 5 + 1)
    }
    check(expected == data.keys(), "incomplete calibration")
    return data


def matched(a, b):
    lookup = plan("far-fhd")
    for (key, mode, tick), low in sorted(a.items()):
        high = b[key, mode, tick]
        check(low[:3] == high[:3], "different observation at shared exposure")
        yield (key, mode, lookup[key][0], tick, *low, high[-1])


def replay(parent, executable, report):
    count, _, original = verify(parent)
    lookup = plan("far-fhd")
    check(count == len(lookup), "input size")
    program = executable.resolve(strict=True)
    version = hashlib.sha256(program.read_bytes()).hexdigest()
    report.mkdir(mode=0o700, parents=True, exist_ok=False)
    a, b = report / "15.tsv", report / "30.tsv"
    with a.open("xb") as trace:
        subprocess.run([program, parent], stdout=trace, check=True)
    with (report / "proof.tsv").open("x", encoding="ascii") as log, b.open("xb") as trace:
        print("input", original, version, sep="\t", file=log)
        for (key, (mm, who)), clip in zip(
            lookup.items(), visits("control", (1500, 2000)), strict=True
        ):
            check((clip.subject, clip.mm) == (who, mm), "motion order")
            with TemporaryDirectory(dir=report) as directory:
                target = Path(directory) / "rate-fhd"
                digest = prepare_clip(clip, key, parent, target, through_ms=800)
                print(key, mm, who, digest, sep="\t", file=log, flush=True)
                subprocess.run([program, target], stdout=trace, check=True)
    records = list(matched(read(a, 15), read(b, 30)))
    table(
        report,
        "calibration.csv",
        ["visit", "mode", "mm", "time_ms", "faces", "raw", "aligned", "track15", "track30"],
        records,
    )


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for item in ("parent", "executable", "destination"):
        parser.add_argument(item, type=Path)
    args = parser.parse_args()
    replay(args.parent, args.executable, args.destination)
