"""Same 5.4 s camera motion at native FHD30. Keep one temporary clip at a time."""

import argparse
import hashlib
import math
import os
import subprocess
import zlib
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from camera import CAMERAS
from motion import sweep
from range_replay import render_sample, verify, visits

MODES = ("original", "dim", "bright", "sidelight", "backlit", "plane", "absent", "rgb")


def full_rate(clip):
    """The first 82 exposures retain their timestamps and trajectory."""
    camera = CAMERAS[clip.profile]
    if camera.fps != 30 or len(clip.frames) != 82:
        raise ValueError("expected the FHD30 enrollment schedule")
    for n in range(len(clip.frames) * 2 - 1):
        ms = camera.stamp(n)
        base = clip.frames[n // 2]
        if n % 2 == 0:
            if ms != base.ms:
                raise ValueError("time alignment")
            yield base
            continue
        t = ms / 1000
        subject = replace(
            base.people[0],
            distance=clip.mm / 1000 + 0.004 * math.cos(t * 3),
            pose=sweep(t),
            x=0.003 * math.sin(t * 2),
            y=0.003 * math.cos(t * 3),
        )
        yield replace(base, ms=ms, people=(subject,))


def prepare_clip(clip, key, parent, target, *, through_ms=None):
    """Link original samples and render only the missing physical exposures."""
    target.mkdir(mode=0o700)
    signature = hashlib.sha256()
    rows = []
    size = 0
    for frame, step in enumerate(full_rate(clip)):
        if through_ms is not None and step.ms > through_ms:
            break
        tag = f"{key}_{frame:04}"
        if frame % 2 == 0:
            old = f"{key}_{frame // 2:04}"
            for ext in (".jpg", ".z"):
                (target / (tag + ext)).symlink_to((parent / (old + ext)).resolve(strict=True))
            jpeg = (target / f"{tag}.jpg").read_bytes()
            grid = zlib.decompress((target / f"{tag}.z").read_bytes())
        else:
            label = f"admission/fhd30/v1/{clip.mm}/{clip.subject}/{frame}"
            jpeg, grid = render_sample(CAMERAS[clip.profile], step, label)
            for ext, payload in ((".jpg", jpeg), (".z", zlib.compress(grid, 1))):
                size += ((len(payload) + 4095) // 4096) * 4096
                if size > 32 * 1024 * 1024:
                    raise ValueError("temporary clip exceeded 32 MiB")
                (target / (tag + ext)).write_bytes(payload)
        signature.update(jpeg)
        signature.update(grid)
        rows.append(f"{tag}\tenroll\tfhd\t{clip.subject}\t{clip.mm}\tcontrol\t{step.ms}\tmesh\n")
    schedule = "".join(rows).encode("ascii")
    (target / "frames.tsv").write_bytes(schedule)
    signature.update(schedule)
    return signature.hexdigest()


def replay(parent, executable, report):
    count, _, original = verify(parent)
    rows = (parent / "clips.tsv").read_text(encoding="ascii").splitlines()
    clips = list(visits("control", (1500, 2000)))
    if len(clips) != count:
        raise ValueError("expected two complete groups")
    program = executable.resolve(strict=True)
    version = hashlib.sha256(program.read_bytes()).hexdigest()
    report.mkdir(mode=0o700, parents=True, exist_ok=False)
    with (report / "proof.tsv").open("x", encoding="ascii") as log:
        print("input", original, version, sep="\t", file=log)
        for row, clip in zip(rows, clips, strict=True):
            key, mm, subject, *_ = row.split("\t")
            if subject != clip.subject or int(mm) != clip.mm:
                raise ValueError("expected the original subject and distance order")
            with TemporaryDirectory(dir=report) as directory:
                frames = Path(directory) / "rate-fhd"
                signature = prepare_clip(clip, key, parent, frames)
                print(key, mm, subject, signature, sep="\t", file=log, flush=True)
                for mode in MODES:
                    result = subprocess.run(
                        [program, mode, frames],
                        check=True,
                        capture_output=True,
                        text=True,
                    )
                    lines = result.stdout.splitlines()
                    if sum(r.startswith(f"E\trate-fhd\t{key}\t") for r in lines) != 1:
                        raise ValueError("missing terminal event")
                    with (report / f"{mode}.tsv").open("a", encoding="utf-8") as output:
                        output.write(result.stdout)
            print("complete", key, flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("parent", type=Path)
    parser.add_argument("executable", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    replay(args.parent, args.executable, args.report)
