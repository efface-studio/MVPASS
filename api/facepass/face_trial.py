"""Paired iPhone pilot. Device reports attendance only, never grants access or a model lease."""

import hmac
import os
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, StrictBool

from . import operators, terminal_members
from .db import bind
from .device import Terminal, terminal
from .member_access import ACTIVE
from .schema import Data, Digest, SignedReply, Stamp
from .security import b64, canonical, epoch, validate_vector
from .visits import record_visit

router = APIRouter(prefix="/v1/device", tags=["iPhone 기기 내 시험 출석"])
CAPACITY = 32
PROFILE = "sface-2021dec-int8-v1"


class Scope(Data):
    trial: UUID


class Gallery(Scope):
    profile: Literal["sface-2021dec-int8-v1"]


class Consent(operators.Grant, Scope):
    member: Digest = Field(repr=False)


class Approval(Consent):
    ref: UUID
    personal: StrictBool
    biometric: StrictBool
    version: Literal[2]
    sharing: Literal["site", "organization"]
    profile: Literal["sface-2021dec-int8-v1"]
    vectors: list[str] = Field(min_length=5, max_length=5, repr=False)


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


def aad(org, site, user, ref, share, expires):
    return canonical(
        ["trial-face-v2", PROFILE, str(org), str(site), str(user), str(ref), share, expires]
    )


@router.post("/trial-enroll", response_model=SignedReply)
def enroll(data: Approval, t: Terminal = Depends(terminal)):
    if not data.personal or not data.biometric:
        raise HTTPException(403, "얼굴 등록과 키오스크 동기화에 동의해야 합니다.")
    permit = permission(t, data)
    share = t.contract.operations.face_sharing
    if share != (data.sharing == "organization"):
        raise HTTPException(409, "공유 범위가 바뀌었습니다. 새 안내를 확인하세요.")
    try:
        raw = b"".join(validate_vector(v) for v in data.vectors)
    except ValueError as e:
        raise HTTPException(422, "얼굴 특징값을 확인할 수 없습니다.") from e
    user = member(t, data)
    key = (t.org, t.site, user)
    # One trial roster per compatible workplace. Never silently truncate the roster.
    t.conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (str(t.org),))
    t.conn.execute(
        "DELETE FROM trial_face_templates WHERE org_id=%s AND site_id=%s AND expires<=%s",
        (t.org, t.site, epoch()),
    )
    if t.conn.execute(
        "SELECT 1 FROM trial_face_templates WHERE org_id=%s AND site_id=%s AND user_id=%s", key
    ).fetchone():
        return t.reply("exists")
    if len(active(t, epoch())) >= CAPACITY:
        return t.reply("full")
    nonce = os.urandom(12)
    ciphertext = t.cfg.box(t.org, t.site).encrypt(
        nonce, raw, aad(*key, data.ref, share, permit["expires"])
    )
    found = t.conn.execute(
        """INSERT INTO trial_face_templates(org_id,site_id,user_id,device_id,trial_id,ref,share_org,
               profile,nonce,ciphertext,expires,consent_version)
           VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,2) ON CONFLICT DO NOTHING RETURNING ref""",
        (*key, t.actor, data.trial, data.ref, share, PROFILE, nonce, ciphertext, permit["expires"]),
    ).fetchone()
    if not found:
        return t.reply("exists")
    t.conn.execute(
        "UPDATE access_permissions SET face_blocked=false WHERE org_id=%s AND site_id=%s AND user_id=%s",
        key,
    )
    t.audit("trial.enrolled", user)
    return t.reply("registered", ref=str(data.ref))


@router.post("/trial-withdraw", response_model=SignedReply)
def withdraw(data: Consent, t: Terminal = Depends(terminal)):
    user = member(t, data)
    t.conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (str(t.org),))
    row = t.conn.execute(
        """DELETE FROM trial_face_templates WHERE org_id=%s AND site_id=%s AND user_id=%s RETURNING ref""",
        (t.org, t.site, user),
    ).fetchone()
    if row:
        t.audit("trial.withdrawn", user)
    return t.reply("removed", ref=str(row["ref"]) if row else None)


def active(t: Terminal, now: int, ref: UUID | None = None):
    # The target must have an independent, active permission. Never accept
    # an organization, site, or user identifier from the gallery request.
    rows = []
    for remote in [False, True] if t.contract.operations.face_sharing else [False]:
        if remote:
            bind(t.conn, t.org)
        rows.extend(
            t.conn.execute(
                """SELECT f.site_id,f.user_id AS id,f.ref,f.share_org,f.expires,f.nonce,f.ciphertext,u.name,u.affiliation
            FROM trial_face_templates f
            JOIN web_members m ON (m.org_id,m.site_id,m.user_id)=(f.org_id,f.site_id,f.user_id)
            JOIN access_permissions dest ON (dest.org_id,dest.site_id,dest.user_id)=(f.org_id,%(site)s,f.user_id)
            """
                + ACTIVE
                + """
            AND f.profile=%(profile)s AND f.expires>%(now)s AND NOT p.face_blocked
            AND dest.enabled AND NOT dest.face_blocked AND dest.starts<=%(now)s AND dest.ends>%(now)s
            AND ((NOT %(remote)s AND f.site_id=%(site)s) OR (%(remote)s AND f.site_id<>%(site)s AND f.share_org))
            AND (%(ref)s::uuid IS NULL OR f.ref=%(ref)s)
            ORDER BY f.ref LIMIT 33 FOR SHARE OF m,u,p,dest""",
                dict(org=t.org, site=t.site, now=now, profile=PROFILE, remote=remote, ref=ref),
            ).fetchall()
        )
        if remote:
            bind(t.conn, t.org, t.site)
    return rows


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
    rows = active(t, now)
    if len(rows) > CAPACITY:
        return t.reply("full")
    approvals = {}
    vectors = {}
    for r in rows:
        ref = str(r["ref"])
        raw = t.cfg.box(t.org, r["site_id"]).decrypt(
            r["nonce"],
            r["ciphertext"],
            aad(t.org, r["site_id"], r["id"], r["ref"], r["share_org"], r["expires"]),
        )
        vectors[ref] = [b64(raw[i : i + 512]) for i in range(0, len(raw), 512)]
        approvals[ref] = ticket(t, data.trial, r["ref"], now)
    return t.reply(
        "eligible",
        checked=now,
        tickets=approvals,
        vectors=vectors,
        profile=PROFILE,
        expires=permit["expires"],
    )


@router.post("/trial-attend", response_model=SignedReply)
def attend(data: Match, t: Terminal = Depends(terminal)):
    permission(t, data)
    now = epoch()
    if not (
        0 <= now - data.checked <= 45
        and hmac.compare_digest(data.ticket, ticket(t, data.trial, data.ref, data.checked))
    ):
        raise HTTPException(403, "얼굴 인증을 다시 시작해 주세요.")
    t.conn.execute("SELECT pg_advisory_xact_lock_shared(hashtextextended(%s,0))", (str(t.org),))
    rows = active(t, now, data.ref)
    if len(rows) != 1:
        return t.reply("disabled")
    row = rows[0]
    result = record_visit(
        t, t.site, row["id"], "attendance", now, event=uuid4(), source="local_face"
    )
    if result == "attended":
        t.audit("trial.attended", row["id"])
    return t.reply(result, name=row["name"], affiliation=row["affiliation"], moment=now)
