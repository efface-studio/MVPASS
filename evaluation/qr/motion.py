"""Replay a moving, unissued member QR without keeping any decoded payloads."""

import argparse
import csv
import gzip
import json
import math
import random
from pathlib import Path

SCENES = ("approach", "tilted", "reflection", "focus", "small84", "small64")
NEGATIVE = ("two", "mixed", "invalid")
FRAMES = 12
CHECKPOINTS = (1, 4, 8, FRAMES)


def trials():
    for scene in (*SCENES, *NEGATIVE):
        for index in range(24 if scene in SCENES else 12):
            yield scene, index


def mode(index, frame):
    # Sample every fourth frame at 30 Hz. Stagger when the code first appears
    # relative to the 360 ms retry budget of a scanner that is already open.
    # "raw" is the regular schedule. The app can still allow one confirmation
    # pass after a candidate from a "retry" slot.
    return "retry" if frame % 3 == index % 3 else "raw"


def render(scene, index):
    from generate import H, W, example, phone
    from PIL import Image, ImageDraw, ImageFilter

    rng = random.Random(f"mvpass-184-{scene}-{index}")
    target = example(rng)
    other = example(rng) if scene == "two" else "https://example.org/"
    if scene == "invalid":
        target = target[:-1] + "!"
    background = Image.new("L", (W, H), rng.randint(55, 165))
    draw = ImageDraw.Draw(background)
    for _ in range(12):
        x, y = rng.randrange(W), rng.randrange(H)
        draw.rectangle((x, y, x + 210, y + 110), rng.randint(25, 210))
    sign = -1 if index % 2 else 1
    origin = (rng.randint(-180, 180), rng.randint(-90, 90))
    for frame in range(FRAMES):
        canvas = background.copy()
        t = min(frame / 7, 1)
        size = int(scene[5:]) if scene.startswith("small") else round(64 + 116 * t)
        effect, sample = "plain", 0
        if scene == "tilted":
            effect, sample = "perspective", 4 - 2 * round(2 * t)
        if scene == "reflection":
            effect, sample = "glare", round(4 * t)
        if scene in ("two", "mixed", "invalid"):
            size = round(160 + 64 * t)
        for side, code in enumerate(
            (target, other) if scene in ("two", "mixed") else (target,)
        ):
            patch = phone(code, size, effect, sample)
            # Small rotation of the screen, mild focus changes and hand drift.
            angle = sign * ((12 + index % 12) * (1 - t) + 3 * math.sin(frame + index))
            patch = patch.rotate(
                angle, Image.Resampling.BICUBIC, expand=True, fillcolor=247
            )
            if scene == "focus":
                patch = patch.filter(ImageFilter.GaussianBlur(2.5 - 1.95 * t))
            x = W // 2 + origin[0] + round(sign * 175 * (1 - t)) + rng.randint(-6, 6)
            y = H // 2 + origin[1] + round(108 * (1 - t)) + rng.randint(-4, 4)
            if scene in ("two", "mixed"):
                x += 350 if side else -350
            canvas.paste(patch, (x - patch.width // 2, y - patch.height // 2))
        yield canvas, target if scene in SCENES else "-"


def generate(directory):
    directory.mkdir(parents=True, exist_ok=False)
    with (directory / "cases.tsv").open("w", encoding="ascii") as out:
        for scene, index in trials():
            for frame, (image, target) in enumerate(render(scene, index)):
                key = f"{scene}-{index}-{frame}"
                out.write(f"{key}\t{target}\t{mode(index, frame)}\n")
                path = directory / f"{key}-1920.y.gz"
                path.write_bytes(
                    gzip.compress(image.tobytes(), compresslevel=2, mtime=0)
                )


def summarize(rows, *, windows=False):
    tracks = {s: [] for s in SCENES}
    raw_tracks = {s: [] for s in SCENES}
    raw_rejections = {s: 0 for s in NEGATIVE}
    for scene, index in trials():
        first = first_raw = None
        previous = None
        for frame in range(FRAMES):
            fields = next(rows, [])
            if len(fields) != 5:
                raise ValueError("incomplete replay")
            key, variant, raw, micros, outcome = fields
            expected = "1920" if windows else mode(index, frame)
            if (
                key != f"{scene}-{index}-{frame}"
                or variant != expected
                or raw not in ("none", "read", "wrong")
                or outcome not in ("none", "read", "wrong")
                or not micros.isdecimal()
            ):
                raise ValueError("unexpected frame, retry mode, outcome or timing")
            if outcome == "wrong" or (scene in NEGATIVE and outcome != "none"):
                raise ValueError(f"unexpected selection in {key}")
            if scene in NEGATIVE:
                if raw == "read":
                    raise ValueError("negative frame cannot exactly match a member")
                raw_rejections[scene] += raw == "none"
                continue
            if raw == "wrong":
                raise ValueError("decoded value changed")
            if raw == "read" and first_raw is None:
                first_raw = frame + 1
            if outcome == "read":
                if previous != "read" or raw != "read":
                    raise ValueError("selection without consecutive agreement")
                if first is None:
                    first = frame + 1
            previous = raw if outcome == "none" else None
        if scene in SCENES:
            tracks[scene].append(first)
            raw_tracks[scene].append(first_raw)
    if next(rows, None) is not None:
        raise ValueError("extra frame")

    def aggregate(first):
        return {
            "trials": len(first),
            "by_frame": {
                str(n): sum(f is not None and f <= n for f in first)
                for n in CHECKPOINTS
            },
            "last_first_read_frame": max(
                (n for n in first if n is not None), default=None
            ),
            "missed": first.count(None),
        }

    return {
        "all": aggregate([n for s in SCENES for n in tracks[s]]),
        "scene": {s: aggregate(tracks[s]) for s in SCENES},
        "without_confirmation": {
            "all": aggregate([n for s in SCENES for n in raw_tracks[s]]),
            "withheld_frames": raw_rejections,
        },
        "withheld_frames": {
            s: sum(name == s for name, _ in trials()) * FRAMES for s in NEGATIVE
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("generate").add_argument("directory", type=Path)
    report = sub.add_parser("report")
    systems = ("apple", "android", "windows")
    for name in systems:
        report.add_argument(name, type=Path)
    args = parser.parse_args()
    if args.command == "generate":
        generate(args.directory)
        return
    result = {}
    for name in systems:
        with getattr(args, name).open(encoding="ascii") as stream:
            result[name] = summarize(
                csv.reader(stream, delimiter="\t"), windows=name == "windows"
            )
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
