"""Render the turntable directly from 3D geometry, without recorded frames."""

import argparse
from pathlib import Path

from PIL import Image, features

from assets import HERE
from mesh import SUBJECTS
from render import Pose, draw, model

HALF_TURN = 60
STEP = 3
WIDTH, HEIGHT = 1176, 672


def views():
    for yaw in range(-HALF_TURN, HALF_TURN + 1, STEP):
        yield str(yaw), Pose(yaw=yaw, smile=0.105)
    for key, pitch in (("up", 15), ("down", -15)):
        yield key, Pose(pitch=pitch, smile=0.105)


def render_group(label, output):
    dest = output / label
    dest.mkdir(parents=True, exist_ok=True)
    for name, pose in views():
        rgba, _ = draw(
            label, pose, WIDTH, HEIGHT, 1520, 0.86, shift=(0, -32), samples=3
        )
        frame = Image.frombytes("RGBA", (WIDTH, HEIGHT), rgba.tobytes())
        frame.save(dest / (name + ".webp"), quality=91, method=4)
    model.cache_clear()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output", type=Path, default=HERE / "deliver" / "assets" / "turn"
    )
    parser.add_argument("--labels", default="".join(SUBJECTS))
    args = parser.parse_args()
    if not args.labels or set(args.labels) - SUBJECTS.keys():
        parser.error("unknown model")
    if not features.check("webp"):
        parser.error("WebP encoder unavailable")
    for label in args.labels:
        render_group(label, args.output)
        print(label, flush=True)


if __name__ == "__main__":
    main()
