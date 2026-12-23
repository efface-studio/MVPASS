"""Session-bound iOS staging. The API has no write access to published packages."""

import base64
import hmac
import os
import shutil
from pathlib import Path
from uuid import UUID, uuid4

from cryptography.exceptions import InvalidSignature
from fastapi import APIRouter, Depends, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from . import ipa
from .platform_console import Operator, operator
from .releases import release
from .schema import Data, Digest
from .security import Settings, epoch

router = APIRouter(prefix="/v1/platform/ota/ios", tags=["iOS 서명본 등록"])


class Start(Data):
    org: UUID
    size: int = Field(strict=True, gt=0, le=ipa.MAX_SIZE)


class Part(BaseModel):
    model_config = ConfigDict(extra="forbid")
    index: int = Field(strict=True, ge=0, le=ipa.MAX_SIZE // ipa.PART)
    body: str = Field(min_length=4, max_length=ipa.PART * 4 // 3)


class Verify(Data):
    digest: Digest


def inbox(cfg: Settings, *, online=False) -> Path:
    if cfg.releases:
        root = cfg.releases.parent / "ipa-inbox"
        if root.is_dir() and not root.is_symlink():
            try:
                if (
                    not online
                    or abs(epoch() - (root / "worker").stat().st_mtime) < ipa.WORKER_TIMEOUT
                ):
                    return root
            except OSError:
                pass
    raise HTTPException(503, "Mac의 iOS 서명 검사 서비스에 연결할 수 없습니다.")


def session(ctx: Operator, cfg: Settings) -> str:
    return cfg.mac("ios-upload-session", ctx.csrf.encode()).hex()


def active(ctx: Operator, org: UUID):
    if not ctx.conn.execute(
        """SELECT id FROM fp.organizations WHERE id=%s AND enabled
        AND 'kiosk'=ANY(features) FOR SHARE""",
        (org,),
    ).fetchone():
        raise HTTPException(409, "키오스크를 사용하는 기관을 선택해 주세요.")


def current(cfg: Settings, org: UUID):
    package = release(cfg, "ios", org)
    return package.info.sha256 if package else None


def load(ctx: Operator, cfg: Settings, ref: UUID, *, shared=False):
    # Exclude transition to verification until all in-flight, independent parts finish.
    lock = "pg_advisory_xact_lock_shared" if shared else "pg_advisory_xact_lock"
    ctx.conn.execute(f"SELECT {lock}(%s,%s)", (139, ref.int % 2147483647))
    path = inbox(cfg) / ref.hex
    if not path.is_symlink():
        try:
            ticket = ipa.read(path / "request.json", ipa.Ticket, cfg.signer.public_key())
            if hmac.compare_digest(ticket.session, session(ctx, cfg)):
                if ticket.expires <= epoch():
                    raise HTTPException(410, "등록 시간이 지났습니다. 파일을 다시 선택하세요.")
                return path, ticket
        except (InvalidSignature, OSError, ValueError):
            pass
    raise HTTPException(404, "등록 요청을 찾을 수 없습니다.")


def result(cfg: Settings, path: Path, ticket: ipa.Ticket) -> ipa.Result | None:
    try:
        answer = ipa.read(path / "result.json", ipa.Result, cfg.signer.public_key())
    except FileNotFoundError:
        return None
    except (InvalidSignature, OSError, ValueError) as exc:
        raise HTTPException(409, "검사 결과를 확인할 수 없습니다.") from exc
    return answer if answer.stage == ticket.stage else None


@router.post("/start", status_code=201)
def start(data: Start, request: Request, ctx: Operator = Depends(operator)):
    cfg = request.app.state.settings
    root = inbox(cfg, online=True)
    active(ctx, data.org)
    ctx.conn.execute("SELECT pg_advisory_xact_lock(139, -1)")
    queued = []
    for path in root.iterdir():
        if path.is_symlink() or not path.is_dir():
            continue
        try:
            item = ipa.read(path / "request.json", ipa.Ticket, cfg.signer.public_key())
            if item.expires <= epoch():
                continue
            answer = result(cfg, path, item)
            if answer and (answer.error or item.stage == "commit"):
                continue
            if item.org == data.org:
                raise HTTPException(
                    409, "이 기관에서 진행 중인 등록이 있습니다. 완료하거나 취소해 주세요."
                )
            queued.append(item.size)
        except FileNotFoundError:
            continue
        except (InvalidSignature, OSError, ValueError) as exc:
            raise HTTPException(503, "등록 폴더를 확인해 주세요.") from exc
    if len(queued) >= 2:
        raise HTTPException(409, "다른 파일을 처리 중입니다. 잠시 뒤 다시 시도하세요.")
    if shutil.disk_usage(root).free < 3 * (sum(queued) + data.size) + 256 * 1024**2:
        raise HTTPException(507, "파일을 검사할 저장 공간이 부족합니다.")
    ticket = ipa.Ticket(
        id=uuid4(),
        session=session(ctx, cfg),
        org=data.org,
        size=data.size,
        previous=current(cfg, data.org),
        expires=epoch() + ipa.LIFETIME,
    )
    path = root / ticket.id.hex
    path.mkdir(mode=0o700)
    try:
        with (path / "payload.ipa").open("xb") as stream:
            stream.truncate(ticket.size)
        (path / "parts").write_bytes(bytes(ticket.count))
        ipa.write(path / "request.json", ticket, cfg.signer)
    except OSError as exc:
        ipa.remove_upload(path)
        raise HTTPException(507, "임시 파일을 만들 수 없습니다.") from exc
    return {"id": ticket.id, "partSize": ipa.PART, "expires": ticket.expires}


@router.post("/{ref}/part")
def part(ref: UUID, data: Part, request: Request, ctx: Operator = Depends(operator)):
    path, ticket = load(ctx, request.app.state.settings, ref, shared=True)
    if ticket.stage != "upload" or data.index >= ticket.count:
        raise HTTPException(409, "업로드 순서를 확인해 주세요.")
    try:
        block = base64.b64decode(data.body, validate=True)
    except ValueError as exc:
        raise HTTPException(422, "전송 내용을 확인해 주세요.") from exc
    offset = data.index * ipa.PART
    if len(block) != min(ipa.PART, ticket.size - offset) or (
        not offset and not block.startswith(b"PK\x03\x04")
    ):
        raise HTTPException(422, "iOS .ipa 파일을 확인해 주세요.")
    try:
        for name, blob, pos in (("payload.ipa", block, offset), ("parts", b"1", data.index)):
            fd = os.open(path / name, os.O_WRONLY | os.O_NOFOLLOW)
            try:
                if os.pwrite(fd, blob, pos) != len(blob):
                    raise OSError("partial write")
            finally:
                os.close(fd)
    except OSError as exc:
        raise HTTPException(507, "전송된 파일을 저장할 수 없습니다.") from exc
    return {"index": data.index}


@router.post("/{ref}/check", status_code=202)
def check(ref: UUID, data: Verify, request: Request, ctx: Operator = Depends(operator)):
    cfg = request.app.state.settings
    path, ticket = load(ctx, cfg, ref)
    inbox(cfg, online=True)
    active(ctx, ticket.org)
    if ticket.stage != "upload" or (path / "parts").read_bytes() != b"1" * ticket.count:
        raise HTTPException(409, "모든 파일 조각을 전송한 뒤 검사할 수 있습니다.")
    ticket.stage = "check"
    ticket.parts_digest = data.digest
    ipa.write(path / "request.json", ticket, cfg.signer)
    return {"status": "checking"}


@router.get("/{ref}")
def status(ref: UUID, request: Request, ctx: Operator = Depends(operator)):
    cfg = request.app.state.settings
    path, ticket = load(ctx, cfg, ref, shared=True)
    answer = result(cfg, path, ticket)
    if answer is None:
        return {
            "status": {"upload": "sending", "check": "checking", "commit": "publishing"}[
                ticket.stage
            ]
        }
    if answer.error or not answer.preview:
        return {"status": "failed", "error": answer.error}
    return {
        "status": "registered" if ticket.stage == "commit" else "ready",
        "preview": answer.preview,
    }


@router.post("/{ref}/commit", status_code=202)
def commit(ref: UUID, data: Verify, request: Request, ctx: Operator = Depends(operator)):
    cfg = request.app.state.settings
    path, ticket = load(ctx, cfg, ref)
    inbox(cfg, online=True)
    active(ctx, ticket.org)
    answer = result(cfg, path, ticket)
    if (
        ticket.stage != "check"
        or not answer
        or answer.error
        or not answer.preview
        or answer.preview.valid_until <= epoch()
        or answer.preview.sha256 != data.digest
        or ticket.previous != current(cfg, ticket.org)
    ):
        raise HTTPException(
            409, "검사한 파일 또는 현재 설치 파일이 바뀌었습니다. 다시 확인해 주세요."
        )
    ticket.stage = "commit"
    ticket.sha256 = data.digest
    ctx.conn.execute(
        """INSERT INTO control.changes(operator_id,action,org_id,snapshot)
        VALUES (%s,'ios.registration',%s,%s)""",
        (
            ctx.id,
            ticket.org,
            Jsonb(
                {
                    "version": answer.preview.version,
                    "build": answer.preview.build,
                    "devices": answer.preview.devices,
                    "sha256": ticket.sha256,
                }
            ),
        ),
    )
    ipa.write(path / "request.json", ticket, cfg.signer)
    return {"status": "publishing"}


@router.post("/{ref}/cancel")
def cancel(ref: UUID, request: Request, ctx: Operator = Depends(operator)):
    cfg = request.app.state.settings
    path, ticket = load(ctx, cfg, ref)
    if ticket.stage == "commit" and not result(cfg, path, ticket):
        raise HTTPException(409, "설치 파일을 등록하고 있습니다.")
    ipa.remove_upload(path)
    return {"status": "closed"}
