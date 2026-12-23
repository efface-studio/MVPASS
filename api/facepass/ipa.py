"""Private hand-off between the operator API and the Mac that verifies Ad Hoc builds."""

import os
import stat
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Literal
from uuid import UUID

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from pydantic import Field

from .releases import Envelope
from .schema import Data, Digest, Stamp
from .security import b64, canonical, decode

PART = 90 * 1024  # Base64 JSON still fits the gateway's 128 KiB limit.
MAX_SIZE = 512 * 1024 * 1024
LIFETIME = 30 * 60
WORKER_TIMEOUT = 120


class Ticket(Data):
    id: UUID
    session: Digest
    org: UUID
    size: int = Field(strict=True, gt=0, le=MAX_SIZE)
    expires: Stamp
    previous: Digest | None
    stage: Literal["upload", "check", "commit"] = "upload"
    parts_digest: Digest | None = None
    sha256: Digest | None = None

    @property
    def count(self) -> int:
        return (self.size + PART - 1) // PART


class Preview(Data):
    version: str = Field(pattern=r"^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$")
    build: int = Field(ge=1, le=2147483647, strict=True)
    valid_until: Stamp
    devices: int = Field(gt=0, le=10000)
    sha256: Digest


class Result(Data):
    id: UUID
    stage: Literal["check", "commit"]
    preview: Preview | None = None
    error: (
        Literal[
            "format", "signature", "expired", "scope", "conflict", "version", "storage", "transfer"
        ]
        | None
    ) = None


def domain(schema: type[Ticket | Result]) -> bytes:
    return b"mvpass-ios-inbox-v1/" + schema.__name__.encode() + b"\n"


def write(path: Path, message: Ticket | Result, key: ec.EllipticCurvePrivateKey):
    body = canonical(message.model_dump(mode="json"))
    sig = key.sign(domain(type(message)) + body, ec.ECDSA(hashes.SHA256()))
    record = Envelope(payload=b64(body), signature=b64(sig))
    with NamedTemporaryFile(dir=path.parent, delete=False, prefix=".stage-") as f:
        f.write(record.model_dump_json().encode())
    os.replace(f.name, path)


def read[T: (Ticket, Result)](path: Path, schema: type[T], key: ec.EllipticCurvePublicKey) -> T:
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_size > 8192:
        raise ValueError("invalid inbox record")
    envelope = Envelope.model_validate_json(path.read_bytes())
    body = decode(envelope.payload)
    key.verify(decode(envelope.signature), domain(schema) + body, ec.ECDSA(hashes.SHA256()))
    record = schema.model_validate_json(body)
    if record.id.hex != path.parent.name:
        raise ValueError("invalid upload")
    return record


def remove_upload(folder: Path):
    if folder.is_symlink() or not folder.is_dir():
        return
    for name in ("request.json", "payload.ipa", "parts", "result.json"):
        (folder / name).unlink(missing_ok=True)
    for stage in folder.glob(".stage-*"):
        stage.unlink(missing_ok=True)
    folder.rmdir()
