"""Stage only public test fixtures for the separate instrumentation APK."""

import os
import shutil
import subprocess
from hashlib import file_digest
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / ".local/android-replay"
SAMPLES = "https://raw.githubusercontent.com/minivision-ai/Silent-Face-Anti-Spoofing/b6d5f04ad78778917853b25c778acef6d5626d15/images/sample/image_"
ASSETS = {
    "portrait.jpg": (
        "https://storage.googleapis.com/mediapipe-assets/portrait.jpg",
        "a6f11efaa834706db23f275b6115058fa87fc7f14362681e6abe14e82749de3e",
    ),
    "T1.jpg": (
        SAMPLES + "T1.jpg",
        "f4455149f488f76205fdee5499ec5261d08ef6279a1cff7b778ea85405331e94",
    ),
    "F1.jpg": (
        SAMPLES + "F1.jpg",
        "4b11b5d7a8a8e4a88f5f16a5426a0a7692e39e5bb45bb03b4ebe5e1606336860",
    ),
    "F2.jpg": (
        SAMPLES + "F2.jpg",
        "fbbea73450ae9d9bb555c8ccac77bf39d234261fe3be4190e3ed2999690c485f",
    ),
    "check-in.webp": (
        ROOT / "web/public/product/check-in.webp",
        "4485593fba3f0759bd8233edc56204285fdd57605dde3f3bea6016bdeabfcd20",
    ),
    "scan.mp4": (
        ROOT / "ops/product-film/enroll/scan.mp4",
        "95501b90ebfb3a7aed494c9e135382ae2aa2ea3341067a84263b0d881916bd0a",
    ),
    "enroll.mp4": (
        ROOT / "web/public/product/enroll.mp4",
        "514ae8de657e5460f302c2f89d4340cb87c799f1349ff68e45968ceaabc15ca5",
    ),
    "portrait-960.mp4": (
        ROOT / "web/public/product/portrait-960.mp4",
        "15476d55c3959c6c42058e2d325e4d9cda100a7ce094fcca59beeea4e692caaf",
    ),
}


def main():
    os.umask(0o077)
    OUT.mkdir(mode=0o700, parents=True, exist_ok=True)
    with TemporaryDirectory(dir=OUT.parent) as folder:
        for name, (src, expected) in ASSETS.items():
            target = OUT / name
            tmp = Path(folder) / name
            if not target.exists():
                if isinstance(src, Path):
                    shutil.copyfile(src, tmp)
                else:
                    subprocess.run(
                        [
                            "curl",
                            "-q",
                            "-fsSL",
                            "--proto",
                            "=https",
                            "--retry",
                            "2",
                            "--max-time",
                            "60",
                            "--max-filesize",
                            "1000000",
                            "-o",
                            tmp,
                            src,
                        ],
                        check=True,
                    )
            with (target if target.exists() else tmp).open("rb") as f:
                if file_digest(f, "sha256").hexdigest() != expected:
                    raise ValueError(name)
            if tmp.exists():
                tmp.replace(target)
    if {p.name for p in OUT.iterdir()} != set(ASSETS):
        raise ValueError("Unexpected fixture")


if __name__ == "__main__":
    main()
