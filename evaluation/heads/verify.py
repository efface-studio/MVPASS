"""Verify the original inputs before analysis. Never trust partial renders."""

import argparse
import hashlib
import re
import zlib
from pathlib import Path

from PIL import Image

from camera import CAMERAS
from produce import visits


def verify(directory: Path) -> str:
    suite, name = directory.name.split("-", 1)
    camera = CAMERAS[name]
    expected = (directory / "checksum").read_text().strip()
    if re.fullmatch(r"[0-9a-f]{64}", expected) is None:
        raise ValueError("invalid checksum")
    digest = hashlib.sha256()
    index = (directory / "frames.tsv").read_bytes()
    rows = iter(index.decode("ascii").splitlines())
    has_depth = name == "fhd" and suite not in (
        "stress",
        "arc",
        "oblique",
        "bands",
        "holdout",
        "blind",
        "third",
        "fourth",
        "fifth",
        "scale",
    )
    for visit_id, visit in enumerate(visits(suite, name)):
        for i, step in enumerate(visit.frames):
            tag = f"{visit_id:05}_{i:04}"
            fields = next(rows, "").split("\t")
            if fields != [
                tag,
                visit.mode,
                name,
                visit.subject,
                str(visit.mm),
                visit.condition,
                str(step.ms),
                "mesh" if has_depth else "-",
            ]:
                raise ValueError(f"{directory.name}: schedule mismatch at {tag}")
            photo = directory / (tag + ".jpg")
            with Image.open(photo) as im:
                if (
                    im.size != (camera.width, camera.height)
                    or im.mode != "RGB"
                    or im.format != "JPEG"
                ):
                    raise ValueError(f"{tag}: invalid frame")
                im.verify()
            digest.update(photo.read_bytes())
            if has_depth:
                raw = (directory / (tag + ".z")).read_bytes()
                stream = zlib.decompressobj()
                raw = stream.decompress(raw, 640 * 360 * 2 + 1)
                if not stream.eof or stream.unused_data:
                    raise ValueError(f"{tag}: invalid compression")
                if len(raw) != 640 * 360 * 2:
                    raise ValueError(f"{tag}: invalid depth size")
                digest.update(raw)
    digest.update(index)
    if next(rows, None) is not None or digest.hexdigest() != expected:
        raise ValueError(f"{directory.name}: checksum or length mismatch")
    return expected


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("inputs", type=Path, nargs="+")
    for folder in parser.parse_args().inputs:
        print(folder.name, verify(folder), flush=True)
