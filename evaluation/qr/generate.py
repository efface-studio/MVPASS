"""Deterministic kiosk QR fixtures. No account, signing key, camera or network required."""

import argparse
import base64
import gzip
import math
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageOps

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "api"))
from facepass.member_codes import matrix

W, H = 1920, 1080
SIZES = (64, 84, 108, 132, 180, 264)
SCENES = ("plain", "tilt", "warp", "dim", "glare", "soft")
REJECT = ("blank", "foreign", "invalid", "cut", "two", "mixed")


def example(randomizer):
    # Synthetic payloads only. None are issued by a running service.
    return "MVP1." + base64.urlsafe_b64encode(randomizer.randbytes(32)).decode().rstrip(
        "="
    )


def phone(value, pixels, scene, sample, alternate=False):
    rows = matrix(value)
    count = len(rows)
    quiet = 4
    size = count + 2 * quiet
    tile = Image.new("L", (size, size), 247)
    for y, line in enumerate(rows):
        for x, bit in enumerate(line):
            if bit == "1":
                tile.putpixel((x + quiet, y + quiet), 17)
    tile = tile.resize((size * 16, size * 16), Image.Resampling.NEAREST)
    if scene == "perspective":
        # Inverse pinhole transform of a flat tilted phone. Width shrinks with yaw.
        n = tile.width
        angles = (19, 29, 36, 43, 49) if alternate else (15, 25, 32, 40, 48)
        c = math.cos(math.radians(angles[sample]))
        q = (0.09 + sample * 0.032) * (-1 if sample % 2 else 1)
        den = c + q / 2
        coeff = (1 - q / 2, 0, n * (den - 1) / 2, -q / 2, c, n * q / 4, -q / n, 0)
        tile = tile.transform(
            (n, n),
            Image.Transform.PERSPECTIVE,
            tuple(x / den for x in coeff),
            Image.Resampling.BICUBIC,
            fillcolor=247,
        )
    if scene == "warp":
        # Deliberate non-projective distortion. Keep separate from a planar tilt.
        n = tile.width
        dx = round(n * (0.07 + 0.018 * sample))
        tile = tile.transform(
            (n, n),
            Image.Transform.QUAD,
            (-dx, -dx, -dx, n + dx, n + dx, n, n + dx, 0),
            Image.Resampling.BICUBIC,
            fillcolor=247,
        )
    if scene == "glare":
        reflection = Image.new("L", tile.size)
        draw = ImageDraw.Draw(reflection)
        start = round(tile.width * (0.19 + sample * 0.08))
        draw.line((start, 0, start + 145, tile.height), 165, 55)
        tile = Image.composite(
            Image.new("L", tile.size, 255),
            tile,
            reflection.filter(ImageFilter.GaussianBlur(20)),
        )
    if scene == "dim":
        tile = tile.point(lambda v: 15 + v * (0.19 + 0.035 * sample))
    side = round(pixels * size / count)
    if alternate and scene == "perspective" and sample % 2:
        tile = tile.rotate(90)
    if scene == "tilt":
        angles = (-30, 17, 44, 91, -68) if alternate else (-32, 13, 45, 88, -72)
        tile = tile.rotate(
            angles[sample],
            Image.Resampling.BICUBIC,
            expand=True,
            fillcolor=247,
        )
        side = round(side * tile.width / (size * 16))
    tile = tile.resize((side, side), Image.Resampling.LANCZOS)
    if scene == "soft":
        tile = tile.filter(ImageFilter.GaussianBlur((0.65, 0.85, 1, 1.15, 1.4)[sample]))
    return tile


def frame(rng, size, scene, sample, alternate=False):
    image = Image.new("L", (W, H), 99)
    draw = ImageDraw.Draw(image)
    for _ in range(8):
        x, y = rng.randrange(W), rng.randrange(H)
        draw.rectangle((x, y, x + 160, y + 80), rng.randrange(40, 180))
    x = W // 2 + rng.randrange(-295, 296)
    y = H // 2 + rng.randrange(-175, 176)
    value = example(rng)
    if scene in ("two", "mixed"):
        other = example(rng) if scene == "two" else "https://example.org/"
        image.paste(phone(value, 258, scene, sample), (446, 378))
        image.paste(phone(other, 258, scene, sample), (1168, 378))
    elif scene != "blank":
        if scene == "invalid":
            value = value[:-1] + "!"
        if scene == "foreign":
            value = "https://example.org/"
        patch = phone(value, size, scene, sample, alternate)
        if scene == "cut":
            patch = patch.crop((0, 0, patch.width * 2 // 3, patch.height))
        patch = ImageOps.expand(patch, border=3, fill=44)
        image.paste(patch, (x - patch.width // 2, y - patch.height // 2))
    return image, "-" if scene in REJECT else value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--alternate", action="store_true", help="다른 원문, 위치, 크기와 기울기로 비교"
    )
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    rng = random.Random(80031 if args.alternate else 180)
    sizes = (72, 92, 116, 144, 188, 244) if args.alternate else SIZES
    with (args.output / "cases.tsv").open("w", encoding="ascii") as out:
        for scene in (*SCENES, *REJECT, "perspective"):
            for size in (240,) if scene in REJECT else sizes:
                for index in range(5):
                    image, target = frame(rng, size, scene, index, args.alternate)
                    key = f"{scene}-{size}-{index}"
                    out.write(f"{key}\t{target}\n")
                    # Compare equivalent fields of view at each height, cropping the
                    # horizontal edges for the pre-change 4:3 path.
                    for width in (640, 1280, W):
                        if width == 640:
                            view = image.crop((240, 0, W - 240, H)).resize(
                                (640, 480), Image.Resampling.LANCZOS
                            )
                        elif width == 1280:
                            view = image.resize((1280, 720), Image.Resampling.LANCZOS)
                        else:
                            view = image
                        destination = args.output / f"{key}-{width}.y.gz"
                        destination.write_bytes(
                            gzip.compress(view.tobytes(), compresslevel=2, mtime=0)
                        )


if __name__ == "__main__":
    main()
