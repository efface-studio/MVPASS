"""Separate time spent at a commanded angle from sensor and progress observations."""

import argparse
import os
from collections import Counter, defaultdict
from pathlib import Path

from admission_summary import table
from admission_trace import check, load, plan
from camera import CAMERAS
from cue_sweep import compact_pose, guided_pose
from front_signal import LEVELS, LIGHTS
from motion import sweep

TRAJECTORIES = {"original": sweep, "guided": guided_pose, "compact": compact_pose}
ANGLES = ("yaw_positive", "yaw_negative", "pitch_positive", "pitch_negative")


def bins(pose):
    """Reporting bands only. A diagonal may qualify on both axes."""
    return tuple(
        name
        for name, coordinate, cutoff in zip(
            ANGLES,
            (pose.yaw, -pose.yaw, pose.pitch, -pose.pitch),
            (15, 15, 12, 12),
            strict=True,
        )
        if coordinate >= cutoff
    )


def exposure_bands(path, fps):
    check(fps in (15, 30), "unsupported camera frequency")
    return {
        ms: bins(TRAJECTORIES[path](ms / 1000))
        for ms in (CAMERAS["fhd"].stamp(n) for n in range(0, 163, 30 // fps))
    }


def summarize(folder, path, fps):
    dataset = "far-fhd" if fps == 15 else "rate-fhd"
    roster = plan(dataset)
    by_time = exposure_bands(path, fps)
    planned = Counter(k for targets in by_time.values() for k in targets)
    counts = defaultdict(Counter)
    totals = Counter()
    for light in LIGHTS:
        log = folder / f"{light}.tsv"
        events, _ = load(log)
        for e in events:
            check(e.dataset == dataset and e.source == "light-" + light, "wrong schedule")
            mm, _ = roster[e.key]
            totals[mm] += 1
            for i, axis in enumerate(ANGLES, start=1):
                counts[mm, axis]["insufficient"] += int(e.samples[i] < 3)
        for line in log.read_text(encoding="utf8").splitlines():
            parts = line.split("\t")
            if parts[0] != "T":
                continue
            mm, _ = roster[parts[2][:5]]
            t = int(parts[5])
            raw = parts[9].split("|raw=")
            check(t in by_time and len(raw) == 2 and raw[1] in LEVELS, "unknown sensor sample")
            for key in (*by_time[t], "all"):
                counts[mm, key][raw[1]] += 1
    for mm in sorted(totals):
        for axis in ("all", *ANGLES):
            observed = counts[mm, axis]
            fields = [observed[name] for name in sorted(LEVELS)]
            potential = len(by_time) if axis == "all" else planned[axis]
            check(sum(fields) <= totals[mm] * potential, "excess observations")
            yield (
                path,
                fps,
                mm,
                axis,
                totals[mm],
                potential,
                sum(fields),
                *fields,
                "" if axis == "all" else observed["insufficient"],
            )


def write(output, paths):
    rows = []
    for path, source in zip(TRAJECTORIES, paths, strict=True):
        if path == "compact":
            check((source / "movement.txt").read_text().strip() == path, "wrong movement")
        half = source if path == "original" else source / "half"
        rows.extend(summarize(half, path, 15))
        rows.extend(summarize(source / "rate", path, 30))
    columns = [
        "movement",
        "fps",
        "mm",
        "angular_band",
        "visits",
        "scheduled_per_visit",
        "observed",
        *sorted(LEVELS),
        "sector_shortage",
    ]
    table(output.parent, output.name, columns, rows)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for option in (*TRAJECTORIES, "output"):
        parser.add_argument(option, type=Path)
    args = parser.parse_args()
    write(args.output, (args.original, args.guided, args.compact))
