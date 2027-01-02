"""Render separate moving enrollment controls. Never resize a near-face image."""

import argparse
import hashlib
import io
import os
import zlib
from dataclasses import replace
from pathlib import Path

from PIL import Image

from camera import CAMERAS
from conditions import SCENES
from motion import sequence
from scene import image
from sensors import sample_depth

LIGHTS = ("control", "dim", "bright", "side-light", "backlit")
LIMIT = 300 * 1024 * 1024


def verify(root):
    """Recompute checksums over the encoded image, native grid and schedule."""
    data = (root / "frames.tsv").read_bytes()
    plan = data.decode("ascii").splitlines()
    expected = (root / "clips.tsv").read_text(encoding="ascii").splitlines()
    whole = hashlib.sha256()
    offset = 0
    for number, row in enumerate(expected):
        key, mm, person, count, signature = row.split("\t")
        if key != f"{number:05}" or int(count) != 82:
            raise ValueError("clip sequence")
        single = hashlib.sha256()
        for frame in range(int(count)):
            tag = f"{key}_{frame:04}"
            if offset >= len(plan):
                raise ValueError("missing frame")
            entry = plan[offset].split("\t")
            if len(entry) != 8 or entry[:5] != [tag, "enroll", "fhd", person, mm]:
                raise ValueError("frame sequence")
            image_bytes = (root / f"{tag}.jpg").read_bytes()
            grid = zlib.decompress((root / f"{tag}.z").read_bytes())
            if len(grid) != 640 * 360 * 2:
                raise ValueError("depth dimensions")
            for digest in (single, whole):
                digest.update(image_bytes)
                digest.update(grid)
            offset += 1
        if single.hexdigest() != signature:
            raise ValueError("clip checksum")
    whole.update(data)
    target = (root / "checksum").read_text(encoding="ascii").strip()
    if not expected or offset != len(plan) or whole.hexdigest() != target:
        raise ValueError("dataset checksum")
    return len(expected), offset, target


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


def render_sample(camera, step, label):
    """Encode one physically rendered frame and its paired sensor sample."""
    seed = int.from_bytes(hashlib.sha256(label.encode("ascii")).digest()[:8], "little")
    pixels, depth = image(camera, step.people, step.light, seed, step.background, True)
    buffer = io.BytesIO()
    Image.fromarray(pixels).save(buffer, format="JPEG", quality=98, subsampling=0)
    return buffer.getvalue(), sample_depth(depth, seed ^ 0x7A61, mode="mesh").tobytes()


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
            jpeg, grid = render_sample(camera, step, label)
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
