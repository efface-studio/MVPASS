"""Mac-only request handler for operator uploads. No socket, Apple account or IPA execution."""

import fcntl
import hashlib
import os
import re
import stat
import subprocess
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from facepass import ipa
from facepass.releases import Package, metadata
from facepass.security import decode, epoch

from release_apps import (
    InvalidIPA,
    check_ipa,
    inspect_ipa,
    ios_owners,
    outside,
    publish,
)


def snapshot(folder: Path, request: ipa.Ticket, copy: Path) -> str:
    # The private copy is the only input passed to the system signature tools.
    parts = hashlib.sha256()
    digest = hashlib.sha256()
    with os.fdopen(
        os.open(folder / "payload.ipa", os.O_RDONLY | os.O_NOFOLLOW), "rb"
    ) as source:
        info = os.fstat(source.fileno())
        check_ipa(
            stat.S_ISREG(info.st_mode) and info.st_size == request.size, "transfer"
        )
        with copy.open("xb") as dest:
            for i in range(request.count):
                block = source.read(ipa.PART)
                check_ipa(
                    len(block) == min(ipa.PART, request.size - i * ipa.PART), "transfer"
                )
                dest.write(block)
                digest.update(block)
                parts.update(hashlib.sha256(block).digest())
    check_ipa(parts.hexdigest() == request.parts_digest, "transfer")
    check_ipa(
        request.stage == "check" or digest.hexdigest() == request.sha256, "transfer"
    )
    return digest.hexdigest()


def check_previous(vault, request, key, build) -> bool:
    dest = vault / "apps" / request.org.hex
    try:
        previous = metadata(dest, "ios", request.org, key)
    except FileNotFoundError:
        check_ipa(not request.previous, "conflict")
    else:
        if request.stage == "commit" and previous.sha256 == request.sha256:
            return True  # Resumed after the atomic rename, before recording completion.
        active = previous.sha256 if previous.valid_until > epoch() else None
        check_ipa(request.previous == active, "conflict")
        check_ipa(build > previous.build, "version")
    return False


def validate(vault, folder, request, private, team):
    public = private.public_key()
    with tempfile.TemporaryDirectory(dir=vault) as work:
        temp = Path(work)
        artifact = temp / "MVPASS.ipa"
        digest = snapshot(folder, request, artifact)
        fields, devices = inspect_ipa(artifact, temp, request.org, team)
        meta = Package(platform="ios", sha256=digest, size=request.size, **fields)
        check_ipa(meta.org_id == request.org, "scope")
        preview = ipa.Preview(
            version=meta.version,
            build=meta.build,
            valid_until=meta.valid_until,
            devices=len(devices),
            sha256=digest,
        )
        with ios_owners(vault, devices, request.org) as reserve:
            registered = check_previous(vault, request, public, meta.build)
            if request.stage == "commit" and not registered:
                check_ipa(
                    ipa.read(folder / "request.json", ipa.Ticket, public) == request,
                    "conflict",
                )
                check_ipa(min(request.expires, meta.valid_until) > epoch(), "expired")
                reserve()
                publish(SimpleNamespace(platform="ios", quiet=True), artifact, fields)
        return preview


def handle(vault, folder, private, team):
    if (
        folder.is_symlink()
        or not folder.is_dir()
        or not re.fullmatch("[a-f0-9]{32}", folder.name)
    ):
        return
    public = private.public_key()
    job = folder / "request.json"
    try:
        request = ipa.read(job, ipa.Ticket, public)
    except (ValueError, OSError, InvalidSignature):
        if folder.stat().st_mtime + ipa.LIFETIME < epoch():
            ipa.remove_upload(folder)
        return
    if request.expires <= epoch():
        ipa.remove_upload(folder)
        return
    if request.stage == "upload":
        return
    result = folder / "result.json"
    if result.exists():
        last = ipa.read(result, ipa.Result, public)
        if last.stage == request.stage:
            return
    try:
        preview = validate(vault, folder, request, private, team)
        answer = ipa.Result(id=request.id, stage=request.stage, preview=preview)
    except (Exception, SystemExit) as exc:  # noqa: BLE001 - isolate parser errors per upload
        # Neither exception text, subprocess output nor provisioning data belongs in logs.
        reason = "format"
        if isinstance(exc, InvalidIPA):
            reason = exc.reason
        elif isinstance(
            exc, (SystemExit, InvalidSignature, subprocess.SubprocessError)
        ):
            reason = "signature"
        elif isinstance(exc, OSError) and not isinstance(exc, FileNotFoundError):
            reason = "storage"
        answer = ipa.Result(id=request.id, stage=request.stage, error=reason)
    if job.exists() and ipa.read(job, ipa.Ticket, public) == request:
        ipa.write(result, answer, private)
        if request.stage == "commit" or answer.error:
            (folder / "payload.ipa").unlink(missing_ok=True)
            (folder / "parts").unlink(missing_ok=True)


def setup(vault):
    outside(vault)
    if vault.is_symlink() or vault.stat().st_mode & 0o077:
        raise SystemExit("운영 폴더 접근 권한을 확인하세요.")
    team = (vault / "ios-team").read_text().strip()
    if not re.fullmatch(r"[A-Z0-9]{10}", team):
        raise SystemExit("배포 서명 팀을 지정하세요.")
    private = serialization.load_der_private_key(
        decode((vault / "signer").read_text().strip()), None
    )
    if not isinstance(private, ec.EllipticCurvePrivateKey) or not isinstance(
        private.curve, ec.SECP256R1
    ):
        raise SystemExit("서비스 서명 키를 확인하세요.")
    for name in ("ipa-inbox", "ios-registry"):
        root = vault / name
        root.mkdir(exist_ok=True, mode=0o700)
        if root.is_symlink() or root.stat().st_mode & 0o077:
            raise SystemExit("설치 파일 폴더 접근 권한을 확인하세요.")
    return private, team


def serve():
    os.umask(0o077)
    vault = Path(os.environ["MVPASS_SECRETS_DIR"])
    inbox = vault / "ipa-inbox"
    with (vault / "ipa-service.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        settings = setup(vault)
        # Accept signed requests from the private OrbStack bind mount only.
        marked = 0
        while True:
            if epoch() - marked >= 10:
                fd = os.open(
                    inbox / "worker", os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600
                )
                try:
                    os.utime(fd)
                finally:
                    os.close(fd)
                marked = epoch()
            for folder in inbox.iterdir():
                try:
                    handle(vault, folder, *settings)
                except (OSError, ValueError, InvalidSignature):
                    # The operator may have cancelled while macOS was verifying.
                    continue
            time.sleep(1)


if __name__ == "__main__":
    serve()
