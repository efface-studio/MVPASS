"""Render a separate immutable holdout, using the original enrollment input."""

import argparse
import hashlib
import os
import shutil
import tempfile
from pathlib import Path

from PIL import Image

from assets import HERE
from blind import SEED as SECOND_SEED
from camera import CAMERAS
from holdout import SEED
from observations import check
from produce import visits
from scene import image
from verify import verify


def noise_key(suite, profile, visit, frame_no, tag):
    if suite == "holdout":
        return f"{SEED}/{profile}/{tag}".encode()
    # Match the same raw noise field across the first four exposures.
    key = f"{visit.subject}/{visit.mm}/{frame_no}"
    return f"{SECOND_SEED}/{profile}/{key}".encode()


def create(root: Path, profile: str, suite="holdout"):
    if suite not in ("holdout", "blind"):
        raise ValueError(suite)
    src = root / "inputs" / f"core-{profile}"
    target = root / suite / f"{suite}-{profile}"
    if target.exists() or target.is_symlink():
        raise FileExistsError(target)
    verify(src)
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        folder = Path(tmp) / target.name
        folder.mkdir()
        rgb_digest = hashlib.sha256()
        rows = []
        for visit_no, visit in enumerate(visits(suite, profile)):
            for i, step in enumerate(visit.frames):
                tag = f"{visit_no:05}_{i:04}"
                path = folder / f"{tag}.jpg"
                if visit.mode == "reference":
                    reference = src / path.name
                    shutil.copyfile(reference, path)
                    check(
                        reference.read_bytes() == path.read_bytes(), "enrollment drift"
                    )
                else:
                    entropy = noise_key(suite, profile, visit, i, tag)
                    seed = int.from_bytes(
                        hashlib.sha256(entropy).digest()[:8], "little"
                    )
                    rgb, _ = image(
                        CAMERAS[profile], step.people, step.light, seed, step.background
                    )
                    Image.fromarray(rgb).save(path, quality=98, subsampling=0)
                    check(
                        path.read_bytes() != (src / path.name).read_bytes(),
                        "reused visit",
                    )
                rgb_digest.update(path.read_bytes())
                row = (
                    tag,
                    visit.mode,
                    profile,
                    visit.subject,
                    visit.mm,
                    visit.condition,
                    step.ms,
                    "-",
                )
                rows.append("\t".join(map(str, row)) + "\n")
        index = "".join(rows).encode("ascii")
        rgb_digest.update(index)
        (folder / "frames.tsv").write_bytes(index)
        (folder / "checksum").write_text(rgb_digest.hexdigest() + "\n")
        signature = verify(folder)
        folder.rename(target)
        print(target.name, len(rows), signature, flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--suite", choices=("holdout", "blind"), default="holdout")
    options = parser.parse_args()
    for name in CAMERAS:
        create(HERE, name, options.suite)
