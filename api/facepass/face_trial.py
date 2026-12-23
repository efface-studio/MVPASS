"""Paired iPhone pilot. Device reports attendance only, never grants access or a model lease."""

import hmac
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, StrictBool

from . import operators, terminal_members
from .device import Terminal, terminal
from .member_access import ACTIVE
from .schema import Data, Digest, SignedReply, Stamp
from .security import epoch
from .visits import record_visit

router = APIRouter(prefix="/v1/device", tags=["iPhone 기기 내 시험 출석"])
CAPACITY = 32


class Scope(Data):
    trial: UUID


class Gallery(Scope):
    refs: list[UUID] = Field(max_length=CAPACITY)


class Consent(operators.Grant, Scope):
    member: Digest = Field(repr=False)


class Approval(Consent):
    ref: UUID
    personal: StrictBool
    biometric: StrictBool
    version: Literal[1]


class Match(Scope):
    ref: UUID
    checked: Stamp
    ticket: Digest = Field(repr=False)


def permission(t: Terminal, data: Scope):
    permit = t.ios_trial()
    if not permit or permit["id"] != data.trial:
        raise HTTPException(403, "이 기기의 시험 사용 기간 또는 권한을 확인하세요.")
    return permit


def member(t: Terminal, data: Consent):
    permission(t, data)
    key = operators.authorized(t, data.grant)
    if not key:
        raise HTTPException(403, "관리자 확인이 필요합니다.")
    account = terminal_members.identity(t, data.member, face_only=True)
    if account["method"] != "kiosk_login":
        raise HTTPException(403, "회원 로그인이 필요합니다.")
    t.conn.execute(
        """UPDATE operator_keys SET grant_hash=NULL,grant_until=NULL
           WHERE org_id=%s AND device_id=%s""",
        (t.org, t.actor),
    )
    terminal_members.forget(t, data.member)
    return account["user_id"]


@router.post("/trial-enroll", response_model=SignedReply)
def enroll(data: Approval, t: Terminal = Depends(terminal)):
    if not data.personal or not data.biometric:
        raise HTTPException(403, "두 항목에 동의해야 등록할 수 있습니다.")
    user = member(t, data)
    # Device lock serializes additions. Do not silently replace another registration.
    if (
        t.conn.execute(
            "SELECT count(*) AS n FROM ios_face_links WHERE org_id=%s AND site_id=%s AND device_id=%s",
            (t.org, t.site, t.actor),
        ).fetchone()["n"]
        >= CAPACITY
    ):
        return t.reply("full")
    found = t.conn.execute(
        """INSERT INTO ios_face_links(org_id,site_id,device_id,trial_id,local_id,user_id,enrolled_at,consent_version)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING local_id""",
        (t.org, t.site, t.actor, data.trial, data.ref, user, epoch(), data.version),
    ).fetchone()
    if not found:
        return t.reply("exists")
    t.audit("trial.enrolled", user)
    return t.reply("registered", ref=str(data.ref))


@router.post("/trial-withdraw", response_model=SignedReply)
def withdraw(data: Consent, t: Terminal = Depends(terminal)):
    user = member(t, data)
    row = t.conn.execute(
        """DELETE FROM ios_face_links WHERE org_id=%s AND site_id=%s AND device_id=%s
        AND trial_id=%s AND user_id=%s RETURNING local_id""",
        (t.org, t.site, t.actor, data.trial, user),
    ).fetchone()
    if row:
        t.audit("trial.withdrawn", user)
    return t.reply("removed", ref=str(row["local_id"]) if row else None)


def active(t: Terminal, trial: UUID, refs: list[UUID], now: int):
    return t.conn.execute(
        """SELECT l.local_id, u.id, u.name, u.affiliation FROM ios_face_links l
        JOIN web_members m ON (m.org_id,m.site_id,m.user_id)=(l.org_id,l.site_id,l.user_id) """
        + ACTIVE
        + """
        AND m.site_id=%(site)s AND l.trial_id=%(trial)s AND l.device_id=%(device)s
        AND l.local_id=ANY(%(refs)s::uuid[]) FOR SHARE OF m,u,p""",
        dict(now=now, org=t.org, site=t.site, trial=trial, device=t.actor, refs=refs),
    ).fetchall()


def ticket(t: Terminal, trial: UUID, ref: UUID, checked: int):
    return t.cfg.mac(
        "ios-attendance",
        t.org.bytes
        + t.site.bytes
        + t.actor.bytes
        + trial.bytes
        + ref.bytes
        + checked.to_bytes(8, "big"),
    ).hex()


@router.post("/trial-gallery", response_model=SignedReply)
def gallery(data: Gallery, t: Terminal = Depends(terminal)):
    permit = permission(t, data)
    now = epoch()
    rows = active(t, data.trial, data.refs, now)
    approvals = {str(r["local_id"]): ticket(t, data.trial, r["local_id"], now) for r in rows}
    return t.reply("eligible", checked=now, tickets=approvals, expires=permit["expires"])


@router.post("/trial-attend", response_model=SignedReply)
def attend(data: Match, t: Terminal = Depends(terminal)):
    permission(t, data)
    now = epoch()
    if not (
        0 <= now - data.checked <= 45
        and hmac.compare_digest(data.ticket, ticket(t, data.trial, data.ref, data.checked))
    ):
        raise HTTPException(403, "얼굴 인증을 다시 시작해 주세요.")
    rows = active(t, data.trial, [data.ref], now)
    if len(rows) != 1:
        return t.reply("disabled")
    row = rows[0]
    result = record_visit(
        t, t.site, row["id"], "attendance", now, event=uuid4(), source="local_face"
    )
    if result == "attended":
        t.audit("trial.attended", row["id"])
    return t.reply(result, name=row["name"], affiliation=row["affiliation"], moment=now)
