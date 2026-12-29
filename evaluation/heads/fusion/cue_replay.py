"""Compare fixed user instructions with one temporary, synchronized FHD clip."""

import argparse
import hashlib
import os
import shutil
import subprocess
import zlib
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from admission_trace import check, plan
from camera import CAMERAS
from cue_sweep import compact_pose, guided_pose
from range_replay import render_sample, verify, visits
from rate_replay import MODES, full_rate, prepare_clip

MIB = 1024**2
PATHS = {"guided": guided_pose, "compact": compact_pose}


def seed_tag(clip, frame):
    # Reuse the nuisance inputs of range_replay and rate_replay. No new
    # identity, retry number, movement or lighting label enters the seed.
    if frame % 2:
        return f"admission/fhd30/v1/{clip.mm}/{clip.subject}/{frame}"
    return f"admission/v1/{clip.mm}/{clip.subject}/{frame // 2}"


def frames(clip, key, parent, dense, half, *, path="guided"):
    pose = PATHS[path]
    prefix = prepare_clip(clip, key, parent, dense, through_ms=1000)
    half.mkdir(mode=0o700)
    high, low = [], []
    digest, sparse = hashlib.sha256(), hashlib.sha256()
    allocated = sum(p.stat().st_blocks * 512 for p in dense.iterdir() if not p.is_symlink())
    for n, step in enumerate(full_rate(clip)):
        tag = f"{key}_{n:04}"
        if step.ms <= 1000:
            rgb = (dense / f"{tag}.jpg").read_bytes()
            grid = zlib.decompress((dense / f"{tag}.z").read_bytes())
        else:
            person = replace(step.people[0], pose=pose(step.ms / 1000))
            rgb, grid = render_sample(
                CAMERAS[clip.profile], replace(step, people=(person,)), seed_tag(clip, n)
            )
            for ext, data in (("jpg", rgb), ("z", zlib.compress(grid, 1))):
                allocated += ((len(data) + 4095) // 4096) * 4096
                check(allocated <= 40 * MIB, "temporary clip exceeds 40 MiB")
                (dense / f"{tag}.{ext}").write_bytes(data)
        digest.update(rgb)
        digest.update(grid)
        row = f"\tenroll\tfhd\t{clip.subject}\t{clip.mm}\tcontrol\t{step.ms}\tmesh\n"
        high.append(tag + row)
        if n % 2 == 0:
            slow = f"{key}_{n // 2:04}"
            for ext in ("jpg", "z"):
                (half / f"{slow}.{ext}").symlink_to((dense / f"{tag}.{ext}").resolve(strict=True))
            sparse.update(rgb)
            sparse.update(grid)
            low.append(slow + row)
    check(len(high) == 163 and len(low) == 82, "changed exposure count")
    for output, schedule, checksum in ((dense, high, digest), (half, low, sparse)):
        data = "".join(schedule).encode("ascii")
        (output / "frames.tsv").write_bytes(data)
        checksum.update(data)
    return prefix, sparse.hexdigest(), digest.hexdigest()


def replay(parent, executable, report, *, path="guided"):
    check(path in PATHS, "unknown movement")
    _, _, receipt = verify(parent)
    program = executable.resolve(strict=True)
    signature = hashlib.sha256(program.read_bytes()).hexdigest()
    report.mkdir(mode=0o700, parents=True, exist_ok=False)
    (report / "movement.txt").write_text(path + "\n", encoding="ascii")
    for directory in ("half", "rate"):
        (report / directory).mkdir(mode=0o700)
    with (report / "proof.tsv").open("x", encoding="ascii") as proof:
        print("input", receipt, signature, sep="\t", file=proof, flush=True)
        for (key, (mm, person)), clip in zip(
            plan("far-fhd").items(), visits("control", (1500, 2000)), strict=True
        ):
            check((mm, person) == (clip.mm, clip.subject), "input order")
            check(shutil.disk_usage(report).free > 384 * MIB, "temporary space")
            with TemporaryDirectory(dir=report) as temp:
                dense, half = Path(temp) / "rate-fhd", Path(temp) / "far-fhd"
                stamps = frames(clip, key, parent, dense, half, path=path)
                print(key, mm, person, *stamps, sep="\t", file=proof, flush=True)
                for subdir, source in (("half", half), ("rate", dense)):
                    for mode in MODES:
                        run = subprocess.run(
                            [program, mode, source], check=True, capture_output=True, text=True
                        )
                        terminal = f"E\t{source.name}\t{key}\t"
                        check(run.stdout.count(terminal) == 1, "expected one session")
                        with (report / subdir / f"{mode}.tsv").open("a", encoding="utf8") as out:
                            out.write(run.stdout)
            print("complete", key, flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for option in ("parent", "executable", "report"):
        parser.add_argument(option, type=Path)
    parser.add_argument("--movement", choices=PATHS, default="guided")
    args = parser.parse_args()
    replay(args.parent, args.executable, args.report, path=args.movement)
