"""Pinned adult synthetic geometry and materials. No user or camera inputs."""

import hashlib
import shutil
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parents[2] / ".local/heads"
REV = "a8bc2d54ff0ac92e78ff71431b1023eda42bf482"
ARCHIVES = {
    "mh.tgz": (
        "https://codeload.github.com/makehumancommunity/makehuman/tar.gz/" + REV,
        "f3b7c08a02a0780db1ca06e1a39e32aa375b469371f89c6d735c84e07ba4c33c",
    ),
    "official.zip": (
        "https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip",
        "b542127a8e25547c7c29c19f2d1d2adb9a664c80396ecd694095dbc8028a0107",
    ),
}


def verify(path, expected):
    with path.open("rb") as src:
        if hashlib.file_digest(src, "sha256").hexdigest() != expected:
            raise ValueError(f"Asset checksum mismatch: {path.name}")


def prepare():
    HERE.mkdir(parents=True, mode=0o700, exist_ok=True)
    for name, (url, checksum) in ARCHIVES.items():
        path = HERE / name
        if not path.exists():
            with tempfile.NamedTemporaryFile(dir=HERE, delete=False) as out:
                partial = Path(out.name)
                try:
                    with urllib.request.urlopen(url, timeout=90) as src:
                        for _ in range(350):
                            chunk = src.read(1 << 20)
                            if not chunk:
                                break
                            out.write(chunk)
                        else:
                            raise ValueError("Oversized asset")
                    out.flush()
                    verify(partial, checksum)
                    partial.replace(path)
                finally:
                    partial.unlink(missing_ok=True)
        verify(path, checksum)
    # Only read data files. Never run code or unpack arbitrary archive paths.
    prefix = f"makehuman-{REV}/makehuman/data/"
    with tarfile.open(HERE / "mh.tgz", "r:gz") as source:
        for item in source:
            if not item.isfile() or not item.name.startswith(prefix):
                continue
            name = item.name[len(prefix) :]
            if not (
                name
                in (
                    "3dobjs/base.obj",
                    "eyes/high-poly/high-poly.obj",
                    "eyes/high-poly/high-poly.mhclo",
                )
                or (
                    name.startswith("targets/")
                    and name.endswith(".target")
                    and name.split("/")[1]
                    in {
                        "chin",
                        "macrodetails",
                        "cheek",
                        "eyebrows",
                        "eyes",
                        "expression",
                        "head",
                        "mouth",
                        "nose",
                        "forehead",
                    }
                )
            ):
                continue
            dest = (HERE / "data" / name).resolve()
            if not dest.is_relative_to((HERE / "data").resolve()):
                raise ValueError(name)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with source.extractfile(item) as inp, dest.open("wb") as out:
                shutil.copyfileobj(inp, out)
    with zipfile.ZipFile(HERE / "official.zip") as system:
        if system.testzip():
            raise ValueError("Damaged material library")


if __name__ == "__main__":
    prepare()
