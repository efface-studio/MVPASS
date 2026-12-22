"""Short-lived opaque passes. The member displays the QR, the paired device reads it."""

import secrets
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import Field
from reportlab.graphics.barcode.qrencoder import QRCode, QRErrorCorrectLevel

from .applications import public_limit
from .device import Terminal, terminal
from .members import LIVE, Member, member
from .schema import Data, SignedReply
from .security import epoch
from .terminal_members import Intent, forget
from .terminal_members import issue as grant_service
from .visits import record_visit

router = APIRouter(tags=["회원 QR"])


class Scan(Data):
    intent: Intent = "attendance"
    code: str = Field(pattern=r"^MVP1\.[A-Za-z0-9_-]{43}$", repr=False)


def matrix(value: str) -> list[str]:
    qr = QRCode(None, QRErrorCorrectLevel.M)
    qr.addData(value)
    qr.make()
    size = qr.getModuleCount()
    return ["".join("1" if qr.isDark(r, c) else "0" for c in range(size)) for r in range(size)]


@router.post("/v1/member/qr")
def issue(ctx: Member = Depends(member)):
    ctx.contract.require("qr")
    public_limit(ctx, ctx.site)
    raw = "MVP1." + secrets.token_urlsafe(32)
    now = epoch()
    digest = ctx.cfg.mac("member-qr", raw.encode())
    expires = min(ctx.expires, now + ctx.contract.qr_seconds)
    ctx.conn.execute(
        """INSERT INTO member_codes(org_id,site_id,account_id,session_digest,digest,issued_at,expires_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s)
        ON CONFLICT (org_id,site_id,account_id) DO UPDATE SET session_digest=excluded.session_digest,
        digest=excluded.digest, issued_at=excluded.issued_at, expires_at=excluded.expires_at,
        used_at=NULL,device_id=NULL,result=NULL""",
        (ctx.org, ctx.site, ctx.account, ctx.digest, digest, now, expires),
    )
    return {"matrix": matrix(raw), "id": digest[:16].hex(), "seconds": expires - now}


@router.get("/v1/member/qr")
def status(ctx: Member = Depends(member)):
    ctx.contract.require("qr")
    row = ctx.conn.execute(
        """SELECT digest,issued_at,expires_at,used_at,result
        FROM member_codes WHERE org_id=%s AND site_id=%s AND account_id=%s AND session_digest=%s""",
        (ctx.org, ctx.site, ctx.account, ctx.digest),
    ).fetchone()
    if not row:
        return {"state": "expired"}
    seconds = max(
        0, min(row["expires_at"], row["issued_at"] + ctx.contract.qr_seconds, ctx.expires) - epoch()
    )
    return {
        "id": row["digest"][:16].hex(),
        "state": row["result"] or ("waiting" if seconds else "expired"),
        "moment": row["used_at"],
        "seconds": seconds,
    }


@router.delete("/v1/member/qr", status_code=204)
def close(
    code_id: str | None = Query(None, pattern=r"^[0-9a-f]{32}$"), ctx: Member = Depends(member)
):
    ctx.conn.execute(
        """DELETE FROM member_codes WHERE org_id=%s AND site_id=%s AND account_id=%s
                        AND session_digest=%s AND used_at IS NULL
                        AND (%s::text IS NULL OR encode(substring(digest from 1 for 16),'hex')=%s)""",
        (ctx.org, ctx.site, ctx.account, ctx.digest, code_id, code_id),
    )


def consume(t: Terminal, code: str, now: int):
    t.contract.require("member", "qr")
    if (
        t.row["purpose"] != "attendance"
        or not t.workplace_row["enabled"]
        or t.workplace_row["deleted_at"]
    ):
        raise HTTPException(403, "회원 QR을 확인할 수 없는 단말입니다.")
    return t.conn.execute(
        """SELECT m.id AS account,m.user_id,u.name,u.affiliation,c.digest
           FROM member_codes c JOIN web_members m
           ON (c.org_id,c.site_id,c.account_id)=(m.org_id,m.site_id,m.id)
        """
        + LIVE
        + """
        AND c.session_digest=s.digest AND c.site_id=%(site)s AND c.digest=%(code)s
        AND c.expires_at>%(now)s AND c.issued_at+o.qr_seconds>%(now)s
        AND c.used_at IS NULL FOR UPDATE OF c""",
        {"org": t.org, "site": t.site, "code": t.cfg.mac("member-qr", code.encode()), "now": now},
    ).fetchone()


def mark(t: Terminal, row: dict, now: int, result: str):
    t.conn.execute(
        """UPDATE member_codes SET used_at=%s,device_id=%s,result=%s
                   WHERE org_id=%s AND site_id=%s AND account_id=%s AND digest=%s""",
        (now, t.actor, result, t.org, t.site, row["account"], row["digest"]),
    )
    t.conn.execute("UPDATE devices SET last_seen=now() WHERE org_id=%s AND id=%s", (t.org, t.actor))


@router.post("/v1/device/member-qr", response_model=SignedReply)
def scan(data: Scan, t: Terminal = Depends(terminal)):
    now = epoch()
    forget(t)
    row = consume(t, data.code, now)
    if not row:
        return t.reply("invalid")
    if data.intent == "service":
        reply = grant_service(t, row, "qr", now)
        mark(t, row, now, "verified")
        return reply
    result = record_visit(t, t.site, row["user_id"], "attendance", now, event=uuid4(), source="qr")
    mark(t, row, now, result)
    return t.reply(result, name=row["name"], affiliation=row["affiliation"], moment=now)
