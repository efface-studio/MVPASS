"""Keep every original 10 Hz sample and fill the physical 30 Hz arrival schedule."""

import argparse
import hashlib
import math
import os
import shutil
import subprocess
import zlib
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from camera import CAMERAS
from campaign import SESSIONS
from motion import VISITORS, sequence
from observations import check
from range_replay import render_sample
from render import Pose
from verify import verify

MIB = 1024**2
MODES = ("ap-pairs", "ap-laps", "ap-mesh", "ap-plane", "ap-absent")


def full_rate(clip):
    camera = CAMERAS[clip.profile]
    check(
        clip.mode == "scan"
        and clip.condition == "arrival"
        and clip.profile == "fhd"
        and clip.mm == 2000
        and len(clip.frames) == 16
        and camera.fps == 30,
        "expected a complete 2 m arrival",
    )
    for n in range(46):
        ms = camera.stamp(n)
        t = ms / 1000
        step = clip.frames[n // 3]
        subject = replace(
            step.people[0],
            distance=clip.mm / 1000 + 0.009 * math.cos(t * 2),
            pose=Pose(
                4 * math.sin(t * 2.9), 2 * math.sin(t * 2), 1.5 * math.cos(t * 5), smile=0.21
            ),
            x=0.009 * math.sin(t * 3) - 0.004,
            y=0.003 * math.cos(t),
        )
        sample = replace(step, people=(subject,), ms=ms)
        if n % 3 == 0:
            check(sample == step, "original trajectory changed")
            yield step
        else:
            yield sample


def link(source, tag, destination, key):
    for suffix in (".jpg", ".z"):
        target = (source / (tag + suffix)).resolve(strict=True)
        (destination / (key + suffix)).symlink_to(target)


def prepare(inputs, folder, repeat):
    """The shorter registration set shares all arrival frames with the longer set."""
    study = "laps-fhd" if repeat else "motion-fhd"
    parent = inputs / study
    target = folder / study
    target.mkdir(mode=0o700)
    index, arrivals = [], []
    digest = hashlib.sha256()
    size = 0
    for i, clip in enumerate(sequence("fhd", repeat=repeat)):
        enrolling = clip.mode == "enroll"
        if not enrolling:
            if clip.mm != 2000:
                continue
            arrivals.append(clip.subject)
        frames = clip.frames if enrolling else full_rate(clip)
        for n, sample in enumerate(frames):
            tag = f"{i:05}_{n:04}"
            if enrolling:
                link(parent, tag, target, tag)
            elif n % 3 == 0:
                link(parent, f"{i:05}_{n // 3:04}", target, tag)
            elif not repeat:
                link(folder / "laps-fhd", tag, target, tag)
            else:
                label = f"arrival/fhd30/v1/{tag}"
                jpeg, grid = render_sample(CAMERAS[clip.profile], sample, label)
                for suffix, payload in ((".jpg", jpeg), (".z", zlib.compress(grid, 1))):
                    size += ((len(payload) + 4095) // 4096) * 4096
                    check(size <= 64 * MIB, "temporary image budget")
                    (target / (tag + suffix)).write_bytes(payload)
            if not enrolling:
                digest.update((target / f"{tag}.jpg").read_bytes())
                digest.update(zlib.decompress((target / f"{tag}.z").read_bytes()))
            index.append(
                f"{tag}\t{clip.mode}\tfhd\t{clip.subject}\t{clip.mm}\t"
                f"{clip.condition}\t{sample.ms}\tmesh\n"
            )
    check("".join(arrivals) == VISITORS, "missing arrival")
    schedule = "".join(index).encode("ascii")
    (target / "frames.tsv").write_bytes(schedule)
    return digest.hexdigest(), hashlib.sha256(schedule).hexdigest()


def run(inputs, executable, report):
    program = executable.resolve(strict=True)
    sha = hashlib.sha256(program.read_bytes()).hexdigest()
    report.mkdir(mode=0o700, parents=True, exist_ok=False)
    check(shutil.disk_usage(report).free >= 512 * MIB, "insufficient temporary space")
    with (report / "proof.tsv").open("x", encoding="ascii") as proof:
        print("runner", sha, sep="\t", file=proof)
        for name in ("laps-fhd", "motion-fhd", "extended-fhd"):
            print(name, verify(inputs / name), sep="\t", file=proof, flush=True)
        with TemporaryDirectory(dir=report) as directory:
            folder = Path(directory)
            first, long = prepare(inputs, folder, True)
            second, short = prepare(inputs, folder, False)
            check(first == second, "different visit imagery")
            print("30Hz", first, long, short, sep="\t", file=proof, flush=True)
            for name in MODES:
                dataset, mode = SESSIONS[name]
                args = ["pairs" if name == "ap-pairs" else mode, folder / f"{dataset}-fhd"]
                if name != "ap-pairs":
                    args.append(inputs / "extended-fhd")
                with (report / (name + ".tsv")).open("xb") as out:
                    subprocess.run([program, *args], stdout=out, check=True)
                print("complete", name, flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for item in ("inputs", "executable", "report"):
        parser.add_argument(item, type=Path)
    args = parser.parse_args()
    run(args.inputs, args.executable, args.report)
