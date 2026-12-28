"""Institution-managed enrollment. A web account confers no face or access rights."""

import json
import os
import secrets
from typing import Literal
from uuid import UUID, uuid4

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from psycopg import Connection
from pydantic import Field

from . import center_members, sheets
from .admin import grant
from .applications import public_limit
from .auth import Admin, admin, passwords
from .db import Scope, bind, connection, needed
from .forms import check_answers, site_form, store_signup
from .schema import Code, Data, FormAnswers, Label, Permission, Stamp, valid_password
from .security import canonical, epoch
from .tenants import check_origin, registered

router = APIRouter(tags=["회원 가입과 승인"])
PENDING_SECONDS = 30 * 86400


class Signup(Data):
    site_id: UUID
    name: Label
    login: Code
    password: str = Field(min_length=8, max_length=256, repr=False)
    form: FormAnswers = Field(default_factory=FormAnswers)
    consent: Literal["web-members-v1"]
    center: center_members.Profile | None = None
    track_status: bool = Field(default=False, strict=True)


class Access(Data):
    signup_open: bool = Field(strict=True)
    member_intake: bool = Field(strict=True)
    help_phone: str | None = Field(
        default=None, max_length=24, pattern=r"^(?:\+?[0-9][0-9 ()-]{5,22}[0-9])?$"
    )
    help_desk: str | None = Field(default=None, max_length=100, pattern=r"^[^\x00-\x1f]*$")


class Approval(Data):
    employee_no: Code
    affiliation: Label | Literal[""] = ""
    ends: Stamp
    existing: bool = Field(default=False, strict=True)


def resolve_scope(request: Request, conn: Connection) -> Scope:
    found = registered(request, conn)
    if not found:
        raise HTTPException(404, "기관 주소를 확인해 주세요.")
    org, policy = found
    policy.require("member")
    return Scope(conn, request.app.state.settings, org, org, None, contract=policy)


def open_form(ctx: Scope, site: UUID):
    bind(ctx.conn, ctx.org, site)
    needed(
        ctx.conn.execute(
            """SELECT id FROM workplaces WHERE org_id=%s AND id=%s AND enabled AND signup_open
           AND deleted_at IS NULL FOR SHARE""",
            (ctx.org, site),
        ).fetchone()
    )
    return site_form(ctx, site, "signup")


@router.get("/v1/member/signup")
def choices(request: Request, conn: Connection = Depends(connection, scope="function")):
    ctx = resolve_scope(request, conn)
    sites = conn.execute(
        """SELECT id,name,location FROM workplaces WHERE org_id=%s AND enabled AND signup_open
           AND deleted_at IS NULL ORDER BY name,id""",
        (ctx.org,),
    ).fetchall()
    if ctx.contract.has(center_members.CENTER):
        for row in sites:
            rules = ctx.contract.operations
            row.update(
                member_profile=True,
                area=rules.area,
                guardian_age=rules.guardian_age,
                pending_days=rules.pending_days,
                today=center_members.today(epoch()).isoformat(),
            )
    return sites


@router.get("/v1/member/signup/{site}")
def form(site: UUID, request: Request, conn: Connection = Depends(connection, scope="function")):
    return open_form(resolve_scope(request, conn), site)


def box_key(ctx: Scope, site: UUID) -> AESGCM:
    return AESGCM(ctx.cfg.derive(f"membership/v1/{ctx.org}/{site}"))


def read_pending(ctx: Scope, row: dict) -> dict:
    box = row["request_box"]
    return json.loads(box_key(ctx, row["site_id"]).decrypt(box[:12], box[12:], row["id"].bytes))


def purge_pending(ctx: Scope, site: UUID):
    now = epoch()
    ctx.conn.execute(
        "DELETE FROM center_pending WHERE org_id=%s AND site_id=%s AND expires_at<=%s",
        (ctx.org, site, now),
    )
    return ctx.conn.execute(
        """DELETE FROM web_members WHERE org_id=%s AND site_id=%s AND user_id IS NULL
            AND requested_at+pending_days*86400<=%s""",
        (ctx.org, site, now),
    )


@router.post("/v1/member/signup", status_code=201)
def signup(
    data: Signup, request: Request, conn: Connection = Depends(connection, scope="function")
):
    check_origin(request)
    return register(resolve_scope(request, conn), data, "web")


def proof(ctx: Scope, code: str):
    raw = code.replace("-", "").replace(" ", "").upper()
    return ctx.cfg.mac("signup-receipt", ctx.org.bytes + raw.encode())


def issue_receipt(ctx: Scope, site: UUID, account: UUID, deadline: int):
    code = "-".join(
        "".join(secrets.choice("23456789ABCDEFGHJKLMNPQRSTUVWXYZ") for _ in range(4))
        for _ in range(4)
    )
    ctx.conn.execute(
        """INSERT INTO signup_receipts(org_id,site_id,account_id,digest,expires_at)
        VALUES(%s,%s,%s,%s,%s)""",
        (ctx.org, site, account, proof(ctx, code), deadline),
    )
    return {"receipt": code, "expires_at": deadline}


def register(
    ctx: Scope, data: Signup, channel: Literal["web", "kiosk"], *, account: UUID | None = None
):
    conn = ctx.conn
    now = epoch()
    center = ctx.contract.has(center_members.CENTER)
    if center != bool(data.center):
        raise HTTPException(422, "기관의 회원가입 화면을 다시 열고 필수 정보를 확인해 주세요.")
    details = {}
    pending_review = True
    if data.center:
        try:
            name = center_members.person_name(data.name)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        details = center_members.consent(ctx, data.center, now, channel)
        pending_review = data.center.requires_review(now, details["guardian_age"])
    else:
        name = data.name
    login = data.login.lower()
    if not valid_password(login, data.password) or data.login == data.password:
        raise HTTPException(422, "비밀번호는 아이디와 다르게 8자 이상 입력해 주세요.")
    answers = check_answers(open_form(ctx, data.site_id), data.form)
    public_limit(ctx, data.site_id)
    purge_pending(ctx, data.site_id)
    account, salt = account or uuid4(), os.urandom(12)
    info = {"name": name, "answers": answers, "consent": data.consent, **details}
    packet = canonical(info)
    box = salt + box_key(ctx, data.site_id).encrypt(salt, packet, account.bytes)
    inserted = conn.execute(
        """INSERT INTO web_members(org_id,site_id,id,login,password_hash,request_box,requested_at,pending_days)
           VALUES(%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id""",
        (
            ctx.org,
            data.site_id,
            account,
            login,
            passwords.hash(data.password),
            box,
            now,
            data.center.pending_days if data.center else PENDING_SECONDS // 86400,
        ),
    ).fetchone()
    if not inserted:
        raise HTTPException(409, "이 아이디는 사용할 수 없습니다. 다른 아이디로 신청해 주세요.")
    if not pending_review:
        result = center_members.activate(ctx, data.site_id, account, info)
        return {"state": result["state"], "number": result["number"]}
    if data.track_status and channel == "web":
        days = data.center.pending_days if data.center else PENDING_SECONDS // 86400
        return {"state": "pending", **issue_receipt(ctx, data.site_id, account, now + days * 86400)}
    return {"state": "pending"}


def enrich(ctx: Scope, account: UUID, name: str, profile: center_members.Profile):
    """Attach optional membership data without replacing an existing login."""
    ctx.contract.require(center_members.CENTER)
    site, now = ctx.site, epoch()
    consent = center_members.consent(ctx, profile, now, "existing")
    review = profile.requires_review(now, consent["guardian_age"])
    needed(
        ctx.conn.execute(
            """SELECT id FROM web_members WHERE org_id=%s AND site_id=%s AND id=%s AND user_id=%s FOR UPDATE""",
            (ctx.org, site, account, ctx.actor),
        ).fetchone()
    )
    if ctx.conn.execute(
        "SELECT 1 FROM center_profiles WHERE org_id=%s AND site_id=%s AND user_id=%s",
        (ctx.org, site, ctx.actor),
    ).fetchone():
        raise HTTPException(409, "이미 등록된 회원입니다.")
    purge_pending(ctx, site)
    if ctx.conn.execute(
        "SELECT 1 FROM center_pending WHERE org_id=%s AND site_id=%s AND account_id=%s",
        (ctx.org, site, account),
    ).fetchone():
        raise HTTPException(409, "이미 동의 확인을 기다리고 있습니다.")
    try:
        center_members.person_name(name)
    except ValueError as exc:
        raise HTTPException(
            422, "등록된 이름을 확인할 수 없습니다. 담당자에게 이름 수정을 요청해 주세요."
        ) from exc
    info = {"name": name, "answers": [], "consent": "web-members-v1", **consent}
    if not review:
        result = center_members.activate(ctx, site, account, info)
        return {"state": "active", "number": result["number"]}
    nonce = os.urandom(12)
    box = nonce + box_key(ctx, site).encrypt(nonce, canonical(info), account.bytes)
    ctx.conn.execute(
        """INSERT INTO center_pending(org_id,site_id,account_id,request_box,requested_at,expires_at)
                       VALUES(%s,%s,%s,%s,%s,%s)""",
        (ctx.org, site, account, box, now, now + 86400 * profile.pending_days),
    )
    ctx.audit("center.profile_requested", ctx.actor, site)
    return {"state": "pending"}


def manage(ctx: Admin, site: UUID):
    ctx.contract.require("member")
    ctx.owner()
    ctx.allow_site(site)


@router.get("/v1/admin/members/{site}")
def accounts(
    site: UUID,
    pending: bool = True,
    offset: int = Query(0, ge=0, le=1000000),
    ctx: Admin = Depends(admin),
    excel: bool = False,
):
    if excel:
        sheets.require(ctx)
        offset = 0
    manage(ctx, site)
    w = ctx.workplace(site)
    rows = ctx.conn.execute(
        """SELECT m.id,m.login,m.site_id,coalesce(m.request_box,p.request_box) AS request_box,
           CASE WHEN %(pending)s AND p.account_id IS NOT NULL THEN p.requested_at ELSE m.requested_at END AS requested_at,
           u.name,u.employee_no,c.number AS member_number,c.linked,
           r.expires_at AS receipt_expires,r.follow_up,
           count(*) OVER() AS total FROM web_members m
           LEFT JOIN users u ON (u.org_id,u.id)=(m.org_id,m.user_id)
           LEFT JOIN center_profiles c ON (m.org_id,m.site_id,m.id)=(c.org_id,c.site_id,c.account_id)
           LEFT JOIN signup_receipts r ON (m.org_id,m.site_id,m.id)=(r.org_id,r.site_id,r.account_id)
           AND %(pending)s AND r.expires_at>%(now)s
           LEFT JOIN center_pending p ON (m.org_id,m.site_id,m.id)=(p.org_id,p.site_id,p.account_id)
           AND p.expires_at>%(now)s
           WHERE m.org_id=%(org)s AND m.site_id=%(site)s AND
           CASE WHEN %(pending)s THEN ((m.user_id IS NULL AND m.requested_at+m.pending_days*86400>%(now)s)
                    OR p.account_id IS NOT NULL) ELSE m.user_id IS NOT NULL END
           ORDER BY requested_at DESC, m.id LIMIT %(limit)s OFFSET %(offset)s""",
        {
            "org": ctx.org,
            "site": site,
            "pending": pending,
            "now": epoch(),
            "limit": sheets.FETCH_ROWS if excel else 20,
            "offset": offset,
        },
    ).fetchall()
    total = rows[0]["total"] if rows else 0
    for row in rows:
        if pending:
            info = read_pending(ctx, row)
            row["name"] = info["name"]
            if info.get("center"):
                row["guardian"] = True
                row["linked"] = info["channel"] == "existing"
        if not row["receipt_expires"]:
            del row["receipt_expires"], row["follow_up"]
        if not row["member_number"]:
            del row["member_number"]
        if row["linked"] is None:
            del row["linked"]
        for col in ("site_id", "request_box", "total"):
            row.pop(col)
    if excel:
        for r in rows:
            r["display_state"] = (
                "가입 완료" if not pending else "보완 요청" if r.get("follow_up") else "가입 대기"
            )
        return sheets.admin_file(ctx, "members", site, rows)
    return {
        "signup_open": w["signup_open"],
        "help_phone": w["help_phone"],
        "help_desk": w["help_desk"],
        "member_intake": w["member_intake"],
        "items": rows,
        "total": total,
    }


@router.put("/v1/admin/members/{site}")
def configure(site: UUID, data: Access, ctx: Admin = Depends(admin)):
    manage(ctx, site)
    w = ctx.workplace(site, lock=True)
    if data.help_phone and sum(ch.isdigit() for ch in data.help_phone) < 7:
        raise HTTPException(422, "전화번호는 숫자 7자리 이상으로 입력하세요.")
    if w["member_intake"] != data.member_intake:
        ctx.contract.require("online")
    ctx.conn.execute(
        """UPDATE workplaces SET signup_open=%s,member_intake=%s,
         help_phone=coalesce(%s,help_phone), help_desk=coalesce(%s,help_desk)
         WHERE org_id=%s AND id=%s""",
        (data.signup_open, data.member_intake, data.help_phone, data.help_desk, ctx.org, site),
    )
    purge_pending(ctx, site)
    ctx.audit("membership.settings", site, site)
    return data


def pending(ctx: Admin, site: UUID, ref: UUID):
    return needed(
        ctx.conn.execute(
            """SELECT m.id,m.login,m.site_id,coalesce(m.request_box,p.request_box) AS request_box
           FROM web_members m LEFT JOIN center_pending p ON
           (m.org_id,m.site_id,m.id)=(p.org_id,p.site_id,p.account_id) AND p.expires_at>%s
           WHERE m.org_id=%s AND m.site_id=%s AND m.id=%s AND
           ((m.user_id IS NULL AND m.requested_at+m.pending_days*86400>%s) OR p.account_id IS NOT NULL)
           FOR UPDATE OF m""",
            (epoch(), ctx.org, site, ref, epoch()),
        ).fetchone()
    )


@router.post("/v1/admin/members/{site}/{ref}/review")
def review(site: UUID, ref: UUID, ctx: Admin = Depends(admin)):
    manage(ctx, site)
    row = pending(ctx, site, ref)
    ctx.audit("membership.review", ref, site)
    return {**read_pending(ctx, row), "login": row["login"]}


@router.post("/v1/admin/members/{site}/{ref}/approve")
def approve(site: UUID, ref: UUID, data: Approval, ctx: Admin = Depends(admin)):
    manage(ctx, site)
    if not ctx.workplace(site, lock=True)["enabled"]:
        raise HTTPException(409, "운영 중인 사업장에서만 가입을 승인할 수 있습니다.")
    row = pending(ctx, site, ref)
    info = read_pending(ctx, row)
    if info.get("center"):
        raise HTTPException(409, "법정대리인 동의 증빙을 확인하는 절차로 승인해 주세요.")
    now = epoch()
    if data.existing:
        # Never match an unverified public request to an existing person by name alone.
        user = ctx.conn.execute(
            """SELECT u.id FROM users u JOIN access_permissions p ON (p.org_id,p.user_id)=(u.org_id,u.id)
               WHERE u.org_id=%s AND p.site_id=%s AND u.employee_no=%s AND u.name=%s AND u.enabled
               AND p.enabled AND p.starts<=%s AND p.ends>%s FOR UPDATE OF u,p""",
            (ctx.org, site, data.employee_no, info["name"], now, now),
        ).fetchone()
        if not user:
            raise HTTPException(409, "이름과 사용자 번호, 사업장 이용 권한을 확인해 주세요.")
    else:
        if data.ends <= now:
            raise HTTPException(422, "이용 종료일은 현재 시각보다 뒤여야 합니다.")
        user = ctx.conn.execute(
            """INSERT INTO users(org_id,name,employee_no,affiliation) VALUES (%s,%s,%s,%s)
               RETURNING id""",
            (ctx.org, info["name"], data.employee_no, data.affiliation),
        ).fetchone()
        grant(
            ctx,
            user["id"],
            site,
            Permission(enabled=True, service_only=True, starts=now, ends=data.ends),
        )
        ctx.audit("person.created", user["id"], site)
    if not ctx.conn.execute(
        "SELECT 1 FROM signup_answers WHERE org_id=%s AND site_id=%s AND user_id=%s",
        (ctx.org, site, user["id"]),
    ).fetchone():
        store_signup(ctx, site, user["id"], info["answers"])
    ctx.conn.execute(
        """UPDATE web_members SET user_id=%s,request_box=NULL WHERE org_id=%s AND site_id=%s AND id=%s""",
        (user["id"], ctx.org, site, ref),
    )
    ctx.audit("membership.approved", user["id"], site)
    return {"id": user["id"]}


@router.post("/v1/admin/members/{site}/{ref}/guardian")
def guardian(site: UUID, ref: UUID, data: center_members.Evidence, ctx: Admin = Depends(admin)):
    manage(ctx, site)
    ctx.contract.require(center_members.CENTER)
    if not ctx.workplace(site, lock=True)["enabled"]:
        raise HTTPException(409, "운영 중인 지점에서만 승인할 수 있습니다.")
    row = pending(ctx, site, ref)
    return center_members.activate(ctx, site, ref, read_pending(ctx, row), evidence=data)


@router.delete("/v1/admin/members/{site}/{ref}", status_code=204)
def remove(site: UUID, ref: UUID, pending: bool, ctx: Admin = Depends(admin)):
    manage(ctx, site)
    if pending:
        # Rejecting supplementary data must not revoke the pre-existing login.
        row = ctx.conn.execute(
            "SELECT id FROM web_members WHERE org_id=%s AND site_id=%s AND id=%s FOR UPDATE",
            (ctx.org, site, ref),
        ).fetchone()
        if (
            row
            and ctx.conn.execute(
                "DELETE FROM center_pending WHERE org_id=%s AND site_id=%s AND account_id=%s",
                (ctx.org, site, ref),
            ).rowcount
        ):
            ctx.audit("membership.declined", ref, site)
            return
    else:
        row = ctx.conn.execute(
            "SELECT user_id FROM center_profiles WHERE org_id=%s AND site_id=%s AND account_id=%s",
            (ctx.org, site, ref),
        ).fetchone()
        if row:
            center_members.withdraw(ctx, site, row["user_id"])
            ctx.audit("membership.revoked", ref, site)
            return
    needed(
        ctx.conn.execute(
            """DELETE FROM web_members WHERE org_id=%s AND site_id=%s AND id=%s
            AND (user_id IS NULL)=%s RETURNING id""",
            (ctx.org, site, ref, pending),
        ).fetchone()
    )
    ctx.audit("membership.declined" if pending else "membership.revoked", ref, site)
