"""Shared-device authentication stays separate from personal browser sessions."""

import secrets
from typing import Literal
from uuid import uuid4

from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field

from .auth import dummy, passwords
from .device import Terminal, terminal
from .member_access import ACTIVE
from .schema import Code, Data, Digest, SignedReply
from .security import epoch
from .visits import record_visit

router = APIRouter(prefix="/v1/device", tags=["단말 회원 확인"])
Intent = Literal["attendance", "service"]
WINDOW = 300


class Login(Data):
    login: Code
    password: str = Field(min_length=1, max_length=256, repr=False)
    intent: Literal["attendance", "service", "trial-face"] = "attendance"


class End(Data):
    grant: Digest = Field(repr=False)


def valid_device(t: Terminal):
    if (
        t.row["purpose"] != "attendance"
        or not t.workplace_row["enabled"]
        or t.workplace_row["deleted_at"]
    ):
        raise HTTPException(403, "회원 확인을 받을 수 없는 단말입니다.")


def require_intake(t: Terminal):
    t.contract.require("onsite")
    if (
        t.row["intake_paused"]
        or not t.conn.execute(
            "SELECT 1 FROM application_portals WHERE org_id=%s AND site_id=%s AND kiosk_enabled FOR SHARE",
            (t.org, t.site),
        ).fetchone()
    ):
        raise HTTPException(403, "현장 접수가 중지되었습니다.")


def forget(t: Terminal, grant: str | None = None):
    digest = t.cfg.mac("kiosk-session", grant.encode()) if grant else None
    t.conn.execute(
        """DELETE FROM terminal_members WHERE org_id=%s AND site_id=%s AND device_id=%s
        AND (%s::bytea IS NULL OR digest=%s)""",
        (t.org, t.site, t.actor, digest, digest),
    )


def issue(
    t: Terminal,
    row: dict,
    method: Literal["qr", "kiosk_login"],
    now: int,
    *,
    face_only: bool = False,
):
    if not face_only:
        require_intake(t)
    grant = secrets.token_hex(32)
    forget(t)
    t.conn.execute(
        """INSERT INTO terminal_members(org_id,site_id,device_id,account_id,digest,method,expires_at,contract_revision,face_only)
           VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            t.org,
            t.site,
            t.actor,
            row["account"],
            t.cfg.mac("kiosk-session", grant.encode()),
            method,
            now + WINDOW,
            t.contract.revision,
            face_only,
        ),
    )
    name = row["name"]
    if t.contract.has("facility_visit") and not face_only:
        from .center_spaces import mask

        name = mask(name)
    return t.reply("verified", grant=grant, name=name, seconds=WINDOW, expires_at=now + WINDOW)


def identity(t: Terminal, grant: str, *, face_only: bool = False):
    valid_device(t)
    row = t.conn.execute(
        """SELECT m.user_id,u.name,k.method FROM terminal_members k
           JOIN web_members m ON (k.org_id,k.site_id,k.account_id)=(m.org_id,m.site_id,m.id) """
        + ACTIVE
        + """
           AND m.site_id=%(site)s AND k.device_id=%(device)s AND k.expires_at>%(now)s
           AND k.face_only=%(face_only)s AND k.contract_revision=o.revision AND k.digest=%(digest)s FOR SHARE OF m,u,p""",
        {
            "org": t.org,
            "site": t.site,
            "device": t.actor,
            "digest": t.cfg.mac("kiosk-session", grant.encode()),
            "face_only": face_only,
            "now": epoch(),
        },
    ).fetchone()
    if not row or not t.contract.has("member", row["method"]):
        raise HTTPException(403, "회원 확인 시간이 끝났습니다. 다시 로그인해 주세요.")
    return row


def attempts(t: Terminal, bucket: bytes):
    return t.conn.execute(
        """INSERT INTO login_limits(org_id,bucket,attempts,reset_at)
           VALUES (%s,%s,1,now()+interval '10 minutes')
           ON CONFLICT(org_id,bucket) DO UPDATE SET attempts=CASE WHEN login_limits.reset_at<=now()
             THEN 1 ELSE login_limits.attempts+1 END, reset_at=CASE WHEN login_limits.reset_at<=now()
             THEN excluded.reset_at ELSE login_limits.reset_at END RETURNING attempts""",
        (t.org, bucket),
    ).fetchone()["attempts"]


@router.post("/member-login", response_model=SignedReply)
def login(data: Login, t: Terminal = Depends(terminal)):
    t.contract.require("member", "kiosk_login")
    valid_device(t)
    if data.intent == "service":
        require_intake(t)
    if data.intent == "trial-face" and not t.trial_permit():
        raise HTTPException(403, "얼굴 등록을 사용할 수 없습니다.")
    forget(t)
    now = epoch()
    key = data.login.lower()
    # Keep failure counters and the single-use request nonce even on rejected credentials.
    device_key = t.cfg.mac("kiosk-attempts", t.org.bytes + t.actor.bytes)
    user_key = t.cfg.mac("kiosk-login", t.org.bytes + key.encode())
    t.conn.execute("DELETE FROM login_limits WHERE org_id=%s AND reset_at<=now()", (t.org,))
    if attempts(t, device_key) > 30 or attempts(t, user_key) > 8:
        return t.reply("limited")
    row = t.conn.execute(
        """SELECT m.id AS account,m.user_id,m.password_hash,u.name,u.affiliation FROM web_members m """
        + ACTIVE
        + """ AND m.site_id=%(site)s AND m.login=%(login)s FOR SHARE OF u,m,p""",
        {"now": now, "org": t.org, "site": t.site, "login": key},
    ).fetchone()
    try:
        verified = passwords.verify(row["password_hash"] if row else dummy, data.password)
    except VerificationError:
        verified = False
    if not row or not verified:
        return t.reply("invalid")
    t.conn.execute(
        "DELETE FROM login_limits WHERE org_id=%s AND bucket=ANY(%s)",
        (t.org, [user_key, device_key]),
    )
    t.conn.execute("UPDATE devices SET last_seen=now() WHERE org_id=%s AND id=%s", (t.org, t.actor))
    if data.intent in {"service", "trial-face"}:
        return issue(t, row, "kiosk_login", now, face_only=data.intent == "trial-face")
    result = record_visit(
        t, t.site, row["user_id"], "attendance", now, event=uuid4(), source="kiosk_login"
    )
    return t.reply(result, name=row["name"], affiliation=row["affiliation"], moment=now)


@router.post("/member-end", response_model=SignedReply)
def end(data: End, t: Terminal = Depends(terminal)):
    forget(t, data.grant)
    return t.reply("cleared")
