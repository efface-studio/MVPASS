"""Render one fixed, replayable test campaign in an ignored directory."""

import argparse
import hashlib
import os
import zlib

from PIL import Image

from arc import sweep_references
from assets import HERE
from bands import sweep
from blind import blind
from camera import CAMERAS
from conditions import changes
from crowd import groups
from fifth import fifth
from fifth_specs import SEED as FIFTH_SEED
from fourth import SEED as FOURTH_SEED
from fourth import fourth
from holdout import holdout
from motion import sequence as movement
from oblique import transfer
from protocol import core, references
from scale import scale
from scene import image
from sensors import sample_depth
from third import SEED as THIRD_SEED
from third import third


def visits(suite, profile):
    if suite == "arc":
        return sweep_references(profile)
    if suite == "oblique":
        return transfer(profile)
    if suite == "fourth":
        return fourth(profile)
    if suite == "fifth":
        return fifth(profile)
    if suite == "scale":
        return scale(profile)
    if suite == "third":
        return third(profile)
    if suite == "blind":
        return blind(profile)
    if suite == "holdout":
        return holdout(profile)
    if suite in ("core", "smoke", "extended"):
        return core(profile, smoke=suite == "smoke", extended=suite == "extended")
    if suite == "bands":
        return sweep(profile)
    if suite == "laps":
        return movement(profile, repeat=True)
    if suite in ("motion", "short"):
        return movement(profile, short=suite == "short")
    if suite == "stress":
        from itertools import chain

        return chain(references(profile, "ABCDGHIJ"), changes(profile), groups(profile))
    raise ValueError(suite)


def generate(suite, profile, *, root=HERE):
    camera = CAMERAS[profile]
    fresh = suite in ("third", "fourth", "fifth")
    dest = root / (suite if fresh else "inputs") / f"{suite}-{profile}"
    dest.mkdir(mode=0o700, parents=True, exist_ok=not fresh)
    rows = []
    digest = hashlib.sha256()
    depth_mode = (
        "mesh"
        if profile == "fhd"
        and not fresh
        and suite not in ("stress", "bands", "arc", "oblique")
        else "-"
    )
    for sequence, visit in enumerate(visits(suite, profile)):
        for i, step in enumerate(visit.frames):
            tag = f"{sequence:05}_{i:04}"
            # Keep the exact enrollment gallery when varying the visit environment.
            base = (
                "extended"
                if suite in ("stress", "bands", "oblique") and visit.mode == "reference"
                else suite
            )
            if suite == "arc":
                base = "arc/v1"
            if suite == "laps":
                base = "motion"
            if suite == "third":
                base = THIRD_SEED
            if suite == "fourth":
                base = FOURTH_SEED
            if suite == "fifth":
                base = FIFTH_SEED
            seed = int.from_bytes(
                hashlib.sha256(f"{base}/{profile}/{tag}".encode()).digest()[:8],
                "little",
            )
            rgb, z = image(
                camera,
                step.people,
                step.light,
                seed,
                step.background,
                depth_mode != "-",
            )
            photo = dest / (tag + ".jpg")
            Image.fromarray(rgb).save(photo, quality=98, subsampling=0)
            digest.update(photo.read_bytes())
            if z is not None:
                data = sample_depth(z, seed ^ 0x7A61, mode=depth_mode).tobytes()
                (dest / (tag + ".z")).write_bytes(zlib.compress(data, 1))
                digest.update(data)
            row = [
                tag,
                visit.mode,
                profile,
                visit.subject,
                visit.mm,
                visit.condition,
                step.ms,
                depth_mode,
            ]
            rows.append("\t".join(str(v) for v in row) + "\n")
        if sequence % 10 == 0:
            print(suite, profile, sequence, len(rows), flush=True)
    index = "".join(rows).encode("ascii")
    digest.update(index)
    (dest / "frames.tsv").write_bytes(index)
    (dest / "checksum").write_text(digest.hexdigest() + "\n")
    print("ready", dest.name, len(rows), digest.hexdigest(), flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "suite",
        choices=[
            "smoke",
            "core",
            "extended",
            "motion",
            "short",
            "stress",
            "arc",
            "oblique",
            "laps",
            "bands",
            "third",
            "fourth",
            "fifth",
        ],
    )
    parser.add_argument("profile", choices=list(CAMERAS))
    args = parser.parse_args()
    generate(args.suite, args.profile)
