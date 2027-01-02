"""Re-render glasses and pose controls without changing the enrollment gallery."""

import argparse
import hashlib
import os
import shutil
from dataclasses import replace
from io import BytesIO
from pathlib import Path

from PIL import Image

import fifth
import fourth
from camera import CAMERAS
from compare_order import INPUTS, confirm_input, input_hash
from fifth_specs import SEED as FIFTH_SEED
from observations import check
from render import Lighting
from scene import image
from verify import verify

TRIALS = {"fourth": (fourth, fourth.SEED), "fifth": (fifth, FIFTH_SEED)}
ARMS = ("bare", "front", "front-bare", "side-light", "front-side-light")


def exposure(step, angles, arm):
    """Subtract the scheduled offset while retaining all three small head movements."""
    check(arm in ARMS, "unknown condition")
    (person,) = step.people
    pose = person.pose
    check(pose.glasses, "only for eyewear exposures")
    yaw, pitch, roll = angles if arm.startswith("front") else (0, 0, 0)
    pose = replace(
        pose,
        yaw=pose.yaw - yaw,
        pitch=pose.pitch - pitch,
        roll=pose.roll - roll,
        glasses=not arm.endswith("bare"),
    )
    light = (
        Lighting((0.75, 0.43, 0.50), 0.86, 0.46)
        if arm.endswith("side-light")
        else step.light
    )
    return replace(step, people=(replace(person, pose=pose),), light=light)


def jpeg(profile, step, base, tag):
    seed = int.from_bytes(
        hashlib.sha256(f"{base}/{profile}/{tag}".encode()).digest()[:8], "little"
    )
    rgb, _ = image(CAMERAS[profile], step.people, step.light, seed, step.background)
    out = BytesIO()
    Image.fromarray(rgb).save(out, "JPEG", quality=98, subsampling=0)
    return out.getvalue()


def prepare(source, output, study, arm):
    module, base = TRIALS[study]
    check(arm in ARMS, "unknown condition")
    folders = [source / f"{study}-{camera}" for camera in INPUTS]
    confirm_input(study, {p.name: verify(p) for p in folders})
    output.mkdir(parents=True, mode=0o700)
    (target,) = (row for row in module.SCHEDULE if row[5])
    results = {}
    for profile, folder in zip(INPUTS, folders, strict=True):
        dest = output / folder.name
        dest.mkdir()
        index = folder / "frames.tsv"
        shutil.copyfile(index, dest / index.name)
        digest = hashlib.sha256()
        changed = 0
        for seq, visit in enumerate(getattr(module, study)(profile)):
            for i, step in enumerate(visit.frames):
                tag = f"{seq:05}_{i:04}"
                current = folder / (tag + ".jpg")
                photo = current.read_bytes()
                if visit.mode == "probe" and visit.condition == target[0]:
                    check(
                        jpeg(profile, step, base, tag) == photo, "base rendering drift"
                    )
                    rendered = exposure(step, target[2:5], arm)
                    seed = f"{base}/lateral" if arm.endswith("side-light") else base
                    replacement = jpeg(profile, rendered, seed, tag)
                    check(replacement != photo, "missing optical change")
                    photo = replacement
                    changed += 1
                (dest / current.name).write_bytes(photo)
                digest.update(photo)
        check(changed == len(module.VISITORS) * 3, "missing changes")
        digest.update(index.read_bytes())
        (dest / "checksum").write_text(digest.hexdigest() + "\n")
        results[dest.name] = verify(dest)
        print(dest.name, changed, results[dest.name], flush=True)
    return input_hash(study, results, INPUTS)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("study", choices=TRIALS)
    parser.add_argument("arm", choices=ARMS)
    args = parser.parse_args()
    print(prepare(args.source, args.output, args.study, args.arm))
