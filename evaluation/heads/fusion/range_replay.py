"""Render separate moving enrollment controls. Never resize a near-face image."""

import argparse
import hashlib
import io
import os
import zlib
from dataclasses import replace
from pathlib import Path

from camera import CAMERAS
from conditions import SCENES
from motion import sequence
from PIL import Image
from scene import image
from sensors import sample_depth

LIGHTS = ("control", "dim", "bright", "side-light", "backlit")
LIMIT = 300 * 1024 * 1024


def visits(light, distances):
    """Keep the original timing, projection, oval motion and millimetre jitter."""
    settings = SCENES[light]
    for distance in distances:
        for visit in sequence("fhd"):
            if visit.mode != "enroll" or visit.mm != 1000:
                continue
            frames = []
            for step in visit.frames:
                person = step.people[0]
                shifted = replace(person, distance=person.distance + (distance - visit.mm) / 1000)
                frames.append(
                    replace(
                        step,
                        people=(shifted,),
                        light=settings.get("room", step.light),
                        background=settings.get("background", step.background),
                    )
                )
            yield replace(visit, mm=distance, condition=light, frames=tuple(frames))


def render(root, light, distances):
    if light not in LIGHTS or not distances or len(set(distances)) != len(distances):
        raise ValueError("invalid study")
    if any(mm not in (650, 1000, 1500, 2000) for mm in distances):
        raise ValueError("not a planned distance")
    root.mkdir(mode=0o700, parents=True, exist_ok=False)
    allocated = 0
    digest = hashlib.sha256()
    index = []
    summary = []
    camera = CAMERAS["fhd"]
    for n, visit in enumerate(visits(light, distances)):
        clip = hashlib.sha256()
        for i, step in enumerate(visit.frames):
            tag = f"{n:05}_{i:04}"
            label = f"admission/v1/{visit.mm}/{visit.subject}/{i}"
            seed = int.from_bytes(hashlib.sha256(label.encode("ascii")).digest()[:8], "little")
            pixels, depth = image(camera, step.people, step.light, seed, step.background, True)
            buffer = io.BytesIO()
            Image.fromarray(pixels).save(buffer, format="JPEG", quality=98, subsampling=0)
            jpeg = buffer.getvalue()
            grid = sample_depth(depth, seed ^ 0x7A61, mode="mesh").tobytes()
            encoded = zlib.compress(grid, 1)
            allocated += sum(((len(b) + 4095) // 4096) * 4096 for b in (jpeg, encoded))
            if allocated > LIMIT:
                raise ValueError("split the study by distance")
            (root / f"{tag}.jpg").write_bytes(jpeg)
            (root / f"{tag}.z").write_bytes(encoded)
            for log in (digest, clip):
                log.update(jpeg)
                log.update(grid)
            index.append(
                f"{tag}\tenroll\tfhd\t{visit.subject}\t{visit.mm}\t{light}\t{step.ms}\tmesh\n"
            )
        summary.append(
            f"{n:05}\t{visit.mm}\t{visit.subject}\t{len(visit.frames)}\t{clip.hexdigest()}\n"
        )
        print(summary[-1], end="", flush=True)
    data = "".join(index).encode("ascii")
    digest.update(data)
    (root / "frames.tsv").write_bytes(data)
    (root / "clips.tsv").write_text("".join(summary), encoding="ascii")
    (root / "checksum").write_text(digest.hexdigest() + "\n", encoding="ascii")
    print(root.name, allocated, len(index), digest.hexdigest())


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("light", choices=LIGHTS)
    parser.add_argument("distances", nargs="+", type=int)
    options = parser.parse_args()
    render(options.root, options.light, options.distances)
