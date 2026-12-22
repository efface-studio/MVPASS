from hashlib import sha256
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from .auth import Admin, admin
from .db import needed
from .schema import Integrity, Release, Signed
from .security import Settings, decode, epoch, verify

router = APIRouter(prefix="/v1/admin", tags=["모델·무결성 검증"])


def artifact(settings: Settings, digest: str) -> bytes:
    path = settings.models / (digest + ".tflite")
    if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= 20 * 1024 * 1024:
        raise HTTPException(409, "모델 파일을 확인해 주세요")
    data = path.read_bytes()
    if data[4:8] != b"TFL3" or sha256(data).hexdigest() != digest:
        raise HTTPException(409, "모델 무결성 확인에 실패했습니다")
    return data


def attest(ctx: Admin, envelope: Signed, kind: type[Release] | type[Integrity]):
    ctx.owner()
    if not ctx.cfg.verifier:
        raise HTTPException(409, "독립 승인 기관의 공개 키가 설정되지 않았습니다")
    try:
        raw = decode(envelope.payload)
        verify(ctx.cfg.verifier, envelope.signature, raw)
        approval = kind.model_validate_json(raw)
    except (ValueError, ValidationError) as e:
        raise HTTPException(422, "승인서 형식이 올바르지 않습니다") from e
    now = epoch()
    if (
        approval.org_id != ctx.org
        or not now - 600 <= approval.issued_at <= now
        or not now < approval.expires_at
        or approval.expires_at <= approval.issued_at
    ):
        raise HTTPException(403, "승인 대상이나 유효기간을 확인해 주세요")
    return approval, sha256(raw).digest()


@router.get("/models")
def list_models(ctx: Admin = Depends(admin)):
    ctx.contract.require("face")
    return ctx.conn.execute(
        """SELECT version,approved_until,disabled FROM model_versions
        WHERE org_id=%s ORDER BY approved_until DESC""",
        (ctx.org,),
    ).fetchall()


@router.post("/models", status_code=201)
def register(data: Signed, ctx: Admin = Depends(admin)):
    ctx.contract.require("face")
    release, proof = attest(ctx, data, Release)
    p = release.profile
    for digest in (p.pad_hash, p.embedding_hash):
        artifact(ctx.cfg, digest)
    ctx.conn.execute(
        """INSERT INTO model_versions(org_id,version,profile,approved_until,approval_hash)
        VALUES (%s,%s,%s,%s,%s)""",
        (ctx.org, p.version, Jsonb(p.model_dump()), release.expires_at, proof),
    )
    ctx.audit("model.approved")
    return {"version": p.version, "expires_at": release.expires_at}


@router.delete("/models/{version}", status_code=204)
def retire(version: str, ctx: Admin = Depends(admin)):
    ctx.contract.require("face")
    ctx.owner()
    needed(
        ctx.conn.execute(
            "UPDATE model_versions SET disabled=true WHERE org_id=%s AND version=%s RETURNING version",
            (ctx.org, version),
        ).fetchone()
    )
    ctx.conn.execute(
        "UPDATE workplaces SET revision=revision+1 WHERE org_id=%s AND model_version=%s",
        (ctx.org, version),
    )
    ctx.audit("model.disabled")


@router.post("/devices/{device_id}/integrity")
def trust(device_id: UUID, data: Signed, ctx: Admin = Depends(admin)):
    ctx.contract.require("face")
    integrity, proof = attest(ctx, data, Integrity)
    device = needed(
        ctx.conn.execute(
            """SELECT d.*,c.public_key,c.integrity_floor,w.model_version AS target
        FROM devices d JOIN device_credentials c ON (d.org_id,d.id)=(c.org_id,c.device_id)
        JOIN workplaces w ON (w.org_id,w.id)=(d.org_id,d.site_id)
        WHERE d.org_id=%s AND d.id=%s FOR UPDATE OF d,c""",
            (ctx.org, device_id),
        ).fetchone()
    )
    if (
        device["local_sync"]
        or device["state"] != "paired"
        or device["public_key"] is None
        or integrity.issued_at <= device["integrity_floor"]
        or integrity.device_id != device_id
        or integrity.platform != device["platform"]
        or integrity.app_version != device["app_version"]
        or integrity.version != device["target"]
        or integrity.expires_at - integrity.issued_at > 86400
        or sha256(device["public_key"]).hexdigest() != integrity.public_key_hash
    ):
        raise HTTPException(403, "단말·앱·모델 또는 키가 승인서와 일치하지 않습니다")
    ctx.conn.execute(
        """UPDATE device_credentials SET trusted_until=%s,approved_app=%s,approved_model=%s,approval_hash=%s,integrity_floor=%s
          WHERE org_id=%s AND device_id=%s""",
        (
            integrity.expires_at,
            integrity.app_version,
            integrity.version,
            proof,
            integrity.issued_at,
            ctx.org,
            device_id,
        ),
    )
    ctx.audit("device.trusted", device_id, device["site_id"])
    return {"trusted_until": integrity.expires_at}
