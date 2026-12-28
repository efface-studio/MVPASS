"""Kiosk enrollment is authorized by a site-scoped administrator on a paired device."""

import hmac
import secrets
from datetime import datetime
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field

from . import terminal_members
from .auth import Admin, admin
from .db import needed
from .device import Terminal, terminal
from .forms import check_answers, site_form, store_signup
from .member_access import LoginTaken, issue_member
from .schema import Data, FormAnswers, Label, MemberCredentials, SignedReply, Stamp
from .security import epoch

router = APIRouter(tags=["현장 관리자와 사용자 등록"])


class KeyRequest(Data):
    valid_until: Stamp
    lifetime_minutes: int = Field(default=60, ge=5, le=1440)
    key: str | None = Field(default=None, pattern=r"^[0-9]{6}$", repr=False)


class Unlock(Data):
    key: str = Field(pattern=r"^[0-9]{6}$", repr=False)


class Grant(Data):
    grant: str = Field(pattern=r"^[a-zA-Z0-9_-]{43}$", repr=False)


class PanelRequest(Grant):
    action: Literal["inspect", "pause", "resume"]


class Registration(Grant):
    member: MemberCredentials | None = Field(default=None, repr=False)
    form: FormAnswers = Field(default_factory=FormAnswers)
    name: Label
    affiliation: Label
    consent_ref: Label | None = None


def operator_digest(scope, device, code):
    return scope.cfg.mac("operator", f"{scope.org}/{scope.site}/{device}/{code}".encode())


@router.post("/v1/admin/devices/{device_id}/operator-key", status_code=201)
def issue(device_id: UUID, data: KeyRequest, ctx: Admin = Depends(admin)):
    ctx.contract.require("people", "kiosk")
    row = needed(
        ctx.conn.execute(
            """SELECT d.site_id FROM devices d JOIN workplaces w
        ON (w.org_id,w.id)=(d.org_id,d.site_id) JOIN device_credentials c
        ON (c.org_id,c.device_id)=(d.org_id,d.id)
        WHERE d.org_id=%s AND d.id=%s AND d.state='paired' AND NOT d.local_sync
        AND c.public_key IS NOT NULL AND w.enabled AND w.deleted_at IS NULL FOR UPDATE OF d""",
            (ctx.org, device_id),
        ).fetchone()
    )
    site = ctx.allow_site(row["site_id"])
    now = epoch()
    if data.valid_until <= now:
        raise HTTPException(422, "신규 사용자의 이용 종료일을 확인해 주세요")
    valid = min(now + data.lifetime_minutes * 60, data.valid_until)
    code = data.key or f"{secrets.randbelow(10**6):06d}"
    digest = ctx.cfg.mac("operator", f"{ctx.org}/{site}/{device_id}/{code}".encode())
    ctx.conn.execute(
        """INSERT INTO operator_keys(org_id,site_id,device_id,admin_id,platform_actor_id,key_hash,expires_at,valid_until)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(org_id,device_id) DO UPDATE SET
        admin_id=excluded.admin_id,platform_actor_id=excluded.platform_actor_id,
        key_hash=excluded.key_hash,expires_at=excluded.expires_at,
        valid_until=excluded.valid_until,failures=0,grant_hash=NULL,grant_until=NULL""",
        (
            ctx.org,
            site,
            device_id,
            None if ctx.platform else ctx.actor,
            ctx.actor if ctx.platform else None,
            digest,
            valid,
            data.valid_until,
        ),
    )
    ctx.audit("operator.issued", device_id, site)
    return {"key": code, "expires_at": valid, "valid_until": data.valid_until}


@router.delete("/v1/admin/devices/{device_id}/operator-key", status_code=204)
def revoke(device_id: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("people", "kiosk")
    d = needed(
        ctx.conn.execute(
            "SELECT site_id FROM devices WHERE org_id=%s AND id=%s FOR UPDATE", (ctx.org, device_id)
        ).fetchone()
    )
    ctx.conn.execute(
        "DELETE FROM operator_keys WHERE org_id=%s AND device_id=%s", (ctx.org, device_id)
    )
    ctx.audit("operator.revoked", device_id, d["site_id"])


def credential(t: Terminal):
    if not t.workplace_row["enabled"] or t.workplace_row["deleted_at"] or t.row["local_sync"]:
        return None
    return t.conn.execute(
        """SELECT k.*,coalesce(k.admin_id,k.platform_actor_id) AS issuer_id,
            coalesce(i.enabled OR a.role='owner',false) AS member_issuer FROM operator_keys k
        LEFT JOIN admins a ON (a.org_id,a.id)=(k.org_id,k.admin_id)
        LEFT JOIN workspace_issuers i ON (i.org_id,i.id)=(k.org_id,k.platform_actor_id)
        WHERE k.org_id=%s AND k.site_id=%s AND k.device_id=%s
        AND (i.enabled OR (a.enabled AND (a.role='owner' OR (a.role='manager' AND a.site_id=k.site_id))))
        AND k.expires_at>%s AND k.failures<5 FOR UPDATE OF k""",
        (t.org, t.site, t.actor, epoch()),
    ).fetchone()


def can_issue_member(t: Terminal, key: dict) -> bool:
    # Only organization owners and authorized platform issuers may provision logins.
    return (
        key["member_issuer"]
        and not t.row["moveface"]
        and t.row["purpose"] != "access"
        and t.contract.has("member")
    )


@router.post("/v1/device/operator", response_model=SignedReply)
def unlock(data: Unlock, t: Terminal = Depends(terminal)):
    t.contract.require("people", "kiosk")
    if t.row["moveface"]:
        if not t.trial_permit():
            raise HTTPException(403, "무브페이스 기기 승인이 필요합니다.")
        terminal_members.forget(t)
    row = credential(t)
    expected = operator_digest(t, t.actor, data.key)
    if not row or not hmac.compare_digest(row["key_hash"], expected):
        if row:
            t.conn.execute(
                """UPDATE operator_keys SET failures=failures+1, grant_hash=NULL,grant_until=NULL
                WHERE org_id=%s AND device_id=%s""",
                (t.org, t.actor),
            )
        # A signed rejection commits both the attempt counter and nonce in this transaction.
        t.audit("operator.failed", t.actor)
        return t.reply("rejected")
    grant = secrets.token_urlsafe(32)
    expiry = min(epoch() + 180, row["expires_at"])
    t.conn.execute(
        """UPDATE operator_keys SET failures=0,grant_hash=%s,grant_until=%s
        WHERE org_id=%s AND device_id=%s""",
        (t.cfg.mac("registration", grant.encode()), expiry, t.org, t.actor),
    )
    t.audit("operator.verified", row["issuer_id"])
    if t.row["moveface"]:
        return t.reply("unlocked", grant=grant, expires_at=expiry)
    return t.reply(
        "unlocked",
        grant=grant,
        expires_at=expiry,
        site_name=t.workplace_row["name"],
        valid_until=row["valid_until"],
        can_enroll=t.ready(),
        can_issue_member=can_issue_member(t, row),
        form=site_form(t, t.site, "signup")
        if t.row["purpose"] != "access"
        else {"revision": 0, "fields": [], "instructions": ""},
        panel=station_details(t),
    )


def authorized(t: Terminal, token: str):
    row = credential(t)
    if (
        row
        and row["grant_hash"]
        and row["grant_until"] > epoch()
        and hmac.compare_digest(row["grant_hash"], t.cfg.mac("registration", token.encode()))
    ):
        return row
    return None


def station_details(t: Terminal):
    today = datetime.fromtimestamp(epoch(), ZoneInfo("Asia/Seoul")).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    start = int(today.timestamp())
    details = t.conn.execute(
        """SELECT d.name,d.intake_paused,
            EXISTS (SELECT 1 FROM application_portals p WHERE p.org_id=d.org_id
                AND p.site_id=d.site_id AND p.kiosk_enabled) AS site_enabled,
            (SELECT count(*) FROM active_visits v WHERE (v.org_id,v.site_id,v.device_id)=(d.org_id,d.site_id,d.id)
                AND v.day=%s AND v.purpose='attendance') AS checks,
            (SELECT count(*) FROM applications a WHERE (a.org_id,a.site_id,a.intake_device_id)=(d.org_id,d.site_id,d.id)
                AND a.submitted_at>=%s AND a.submitted_at<%s) AS requests
            FROM devices d WHERE d.org_id=%s AND d.site_id=%s AND d.id=%s""",
        (today.date(), start, start + 86400, t.org, t.site, t.actor),
    ).fetchone()
    intake = t.contract.has("onsite") and t.row["purpose"] == "attendance"
    return {
        "name": details["name"],
        "checks": details["checks"] if t.row["purpose"] == "attendance" else None,
        "requests": details["requests"] if intake else None,
        "site_enabled": intake and details["site_enabled"],
        "paused": intake and details["intake_paused"],
        "face": t.contract.has("face") and t.row["platform"] != "windows",
    }


@router.post("/v1/device/operator-panel", response_model=SignedReply)
def panel(data: PanelRequest, t: Terminal = Depends(terminal)):
    t.contract.require("people", "kiosk")
    if not authorized(t, data.grant):
        return t.reply("rejected")
    if data.action != "inspect":
        t.contract.require("onsite")
        if t.row["purpose"] != "attendance":
            return t.reply("rejected")
        paused = data.action == "pause"
        if paused != t.row["intake_paused"]:
            t.conn.execute(
                """UPDATE devices SET intake_paused=%s WHERE org_id=%s AND site_id=%s AND id=%s""",
                (paused, t.org, t.site, t.actor),
            )
            if paused:
                t.conn.execute(
                    "DELETE FROM terminal_members WHERE org_id=%s AND site_id=%s AND device_id=%s",
                    (t.org, t.site, t.actor),
                )
            t.audit("operator.intake_" + data.action, t.actor, t.site)
    return t.reply("panel", panel=station_details(t))


@router.post("/v1/device/register", response_model=SignedReply)
def register(data: Registration, t: Terminal = Depends(terminal)):
    t.contract.require("people", "kiosk")
    row = authorized(t, data.grant)
    now = epoch()
    if t.row["purpose"] == "access" or not row:
        return t.reply("rejected")
    t.conn.execute(
        """UPDATE operator_keys SET grant_hash=NULL,grant_until=NULL
        WHERE org_id=%s AND device_id=%s""",
        (t.org, t.actor),
    )
    if data.member and not can_issue_member(t, row):
        return t.reply("rejected", reason="member_unavailable")
    if data.consent_ref and not t.ready():
        return t.reply("unavailable")
    # A response lost after commit must not silently create a second profile at the same site.
    if t.conn.execute(
        """SELECT 1 FROM users u JOIN access_permissions a
           ON (a.org_id,a.user_id)=(u.org_id,u.id) WHERE u.org_id=%s AND a.site_id=%s
           AND lower(u.name)=lower(%s) AND lower(u.affiliation)=lower(%s) LIMIT 1""",
        (t.org, t.site, data.name, data.affiliation),
    ).fetchone():
        return t.reply("exists")
    try:
        answers = check_answers(site_form(t, t.site, "signup"), data.form)
    except HTTPException as exc:
        return t.reply("rejected", reason=exc.detail)
    # Consume the one-use grant even on a conflict. The savepoint covers both records.
    try:
        with t.conn.transaction():
            return register_person(t, row, data, now, answers)
    except LoginTaken:
        return t.reply("rejected", reason="member_login_taken")


def register_person(t: Terminal, row: dict, data: Registration, now: int, answers: list[dict]):
    user = uuid4()
    number = "FP-" + user.hex[:16].upper()
    t.conn.execute("SELECT set_config('fp.registration',%s,true)", (str(user),))
    t.conn.execute(
        """INSERT INTO users(org_id,id,name,affiliation,employee_no)
        VALUES (%s,%s,%s,%s,%s)""",
        (t.org, user, data.name, data.affiliation, number),
    )
    t.conn.execute("SELECT set_config('fp.registration','',true)")
    t.conn.execute(
        """INSERT INTO access_permissions(org_id,site_id,user_id,enabled,starts,ends,service_only)
        VALUES (%s,%s,%s,true,%s,%s,true)""",
        (t.org, t.site, user, now, row["valid_until"]),
    )
    store_signup(t, t.site, user, answers)
    if data.member:
        issue_member(t, t.site, user, data.member)
    t.audit("person.registered", user)
    t.conn.execute(
        """INSERT INTO audit_logs(org_id,site_id,actor_id,action,target_id)
        VALUES(%s,%s,%s,'operator.registered',%s)""",
        (t.org, t.site, row["issuer_id"], user),
    )
    # No template exists yet. Do not invalidate other devices' leases until enrollment.
    if not data.consent_ref:
        return t.reply("registered", employee_no=number)
    t.conn.execute(
        """UPDATE access_permissions SET basis='consent',basis_ref=%s,basis_at=now()
        WHERE org_id=%s AND site_id=%s AND user_id=%s""",
        (data.consent_ref, t.org, t.site, user),
    )
    ticket = f"{secrets.randbelow(10**10):010d}"
    t.conn.execute(
        """INSERT INTO enrollment_tickets(org_id,site_id,user_id,device_id,ticket_hash,expires_at)
        VALUES (%s,%s,%s,%s,%s,now()+interval '5 minutes')""",
        (t.org, t.site, user, t.actor, t.cfg.mac("ticket", ticket.encode())),
    )
    t.audit("face.ticket", user)
    return t.reply("registered", employee_no=number, ticket=ticket)
