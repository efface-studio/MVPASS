"""The private release directory is populated by the release machine, outside the web root and mounted read-only."""

import hashlib
import stat
import threading
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Literal
from uuid import UUID

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from pydantic import Field, model_validator

from .schema import Data, Digest, Stamp
from .security import Settings, decode, epoch

Platform = Literal["android", "ios", "windows"]
FILES = {
    "android": ("MVPASS.apk", "application/vnd.android.package-archive"),
    "ios": ("MVPASS.ipa", "application/octet-stream"),
    "windows": ("MVPASS-Windows-x64.zip", "application/zip"),
}
DOMAIN = b"mvpass-release-v1\n"


def platform_for(platform: str) -> Platform:
    return "ios" if platform == "ipados" else platform


class Package(Data):
    platform: Platform
    version: str = Field(pattern=r"^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$")
    build: int = Field(ge=1, le=2147483647, strict=True)
    size: int = Field(gt=0, le=512 * 1024 * 1024, strict=True)
    sha256: Digest
    certificate: Digest | None = None
    # An IPA contains a list of approved devices. Never share one across organizations.
    org_id: UUID | None = None
    valid_until: Stamp | None = None

    @model_validator(mode="after")
    def check_release(self):
        if self.platform == "ios":
            if not self.org_id or not self.valid_until or not self.certificate:
                raise ValueError("등록된 기기용 iOS 배포 정보가 필요합니다.")
        elif self.org_id is not None or self.valid_until is not None:
            raise ValueError("공통 배포 파일의 범위를 확인하세요.")
        if self.platform == "android" and not self.certificate:
            raise ValueError("Android 서명 정보가 필요합니다.")
        if self.platform == "windows" and self.certificate is not None:
            raise ValueError("현재 Windows 패키지의 서명 방식을 확인하세요.")
        return self

    def public(self):
        return self.model_dump(exclude={"org_id"}) | {"name": FILES[self.platform][0]}


class Envelope(Data):
    payload: str
    signature: str


@dataclass(frozen=True)
class Release:
    info: Package
    path: Path


_verify_lock = threading.Lock()


@lru_cache(maxsize=64)
def _digest(path: Path, device: int, inode: int, size: int, mtime: int, ctime: int) -> str:
    # New inode or metadata changes invalidate the cache. Only immutable, content-addressed
    # files are published. Uploads stay outside this read-only volume.
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def metadata(
    folder: Path, platform: Platform, org: UUID, key: ec.EllipticCurvePublicKey
) -> Package:
    manifest = folder / f"{platform}.json"
    if folder.is_symlink() or manifest.is_symlink() or manifest.stat().st_size > 8192:
        raise ValueError("invalid release manifest")
    signed = Envelope.model_validate_json(manifest.read_bytes())
    data = decode(signed.payload)
    key.verify(decode(signed.signature), DOMAIN + data, ec.ECDSA(hashes.SHA256()))
    info = Package.model_validate_json(data)
    if info.platform != platform or (info.org_id and info.org_id != org):
        raise ValueError("wrong release scope")
    return info


def release(cfg: Settings, platform: Platform, org: UUID) -> Release | None:
    root = cfg.releases
    if root is None:
        return None
    folder = root / org.hex if platform == "ios" else root
    try:
        info = metadata(folder, platform, org, cfg.signer.public_key())
        if info.valid_until is not None and info.valid_until <= epoch():
            return None
        artifact = folder / (info.sha256 + Path(FILES[platform][0]).suffix)
        f = artifact.lstat()
        if not stat.S_ISREG(f.st_mode) or f.st_size != info.size:
            return None
        with _verify_lock:
            digest = _digest(artifact, f.st_dev, f.st_ino, f.st_size, f.st_mtime_ns, f.st_ctime_ns)
        return Release(info, artifact) if digest == info.sha256 else None
    except (InvalidSignature, OSError, ValueError, TypeError):
        return None
