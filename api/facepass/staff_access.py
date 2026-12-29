"""Explicit staff handoff and controls limited to the signed-in account."""

import hmac
import secrets
from typing import Literal
from uuid import UUID

from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import Field

from . import auth, members, tenants
from . import platform_console as platform
from .auth import Admin, admin, passwords, session_hash, throttle_login
from .db import bind, needed
from .features import contract_for
from .operations import PasswordChange, Revision, amended, verify_operator
from .platform_console import Operator, lock_customer, operator
from .schema import Code, Data, valid_password
from .security import epoch

router = APIRouter(prefix="/v1")
invalid = "코드와 계정을 다시 확인하세요. 만료된 코드는 새로 발급받으세요."


def personal(ctx: Admin):
    if ctx.platform:
        raise HTTPException(403, "운영자 내 계정에서 관리하세요.")


@router.put("/admin/account/password", status_code=204)
def change_password(data: PasswordChange, response: Response, ctx: Admin = Depends(admin)):
    personal(ctx)
    if data.password == data.current or not valid_password(ctx.login, data.password):
        raise HTTPException(422, "아이디·현재 비밀번호와 다른 8자 이상의 비밀번호를 입력하세요.")
    bucket = ctx.cfg.mac("staff-change", ctx.actor.bytes)
    throttle_login(ctx.conn, ctx.org, bucket)
    row = needed(
        ctx.conn.execute(
            "SELECT password_hash FROM admins WHERE org_id=%s AND id=%s AND enabled",
            (ctx.org, ctx.actor),
        ).fetchone()
    )
    try:
        passwords.verify(row["password_hash"], data.current)
    except VerificationError:
        ctx.conn.commit()
        raise HTTPException(403, "현재 비밀번호를 확인해 주세요.") from None
    changed = ctx.conn.execute(
        "SELECT fp.replace_admin_secret(%s,%s,%s) AS person",
        (session_hash(ctx.token), row["password_hash"], passwords.hash(data.password)),
    ).fetchone()
    if changed["person"] != ctx.actor:
        raise HTTPException(401, "계정 상태가 바뀌었습니다. 다시 로그인해 주세요.")
    ctx.conn.execute("DELETE FROM login_limits WHERE org_id=%s AND bucket=%s", (ctx.org, bucket))
    ctx.audit("admin.password", ctx.actor)
    response.delete_cookie(
        auth.COOKIE,
        path="/v1/admin",
        httponly=True,
        samesite="strict",
        secure=ctx.cfg.origin.startswith("https://"),
    )


def describe_access(ctx: Operator, org: UUID, role: str, site: UUID | None) -> str:
    role_name = {"owner": "조직 관리자", "manager": "사업장 관리자", "auditor": "조회 담당자"}[role]
    if site is None:
        return role_name
    place = ctx.conn.execute(
        "SELECT name FROM fp.workplaces WHERE org_id=%s AND id=%s", (org, site)
    ).fetchone()
    return role_name + " · " + (place["name"] if place else "종료된 사업장")


class StaffAction(Revision):
    action: Literal["invite", "recovery", "role", "revoke"]
    login: Code
    target: UUID | None = None
    role: Literal["owner", "manager", "auditor"] | None = None
    site_id: UUID | None = None
    current: str = Field(min_length=1, max_length=256, repr=False)
    verified: Literal[True]


@router.get("/platform/organizations/{org_id}/staff-codes")
def pending(org_id: UUID, ctx: Operator = Depends(operator)):
    bind(ctx.conn, org_id)
    return ctx.conn.execute(
        """SELECT id,login,role,site_id,admin_id IS NOT NULL AS recovery,expires_at
        FROM control.staff_codes WHERE org_id=%s AND expires_at>now() ORDER BY expires_at""",
        (org_id,),
    ).fetchall()


@router.post("/platform/organizations/{org_id}/staff-codes")
def change_staff(
    org_id: UUID, data: StaffAction, request: Request, ctx: Operator = Depends(operator)
):
    org = lock_customer(ctx, org_id, data.revision)
    bind(ctx.conn, org_id)
    if not org["enabled"] and data.action != "revoke":
        raise HTTPException(409, "중지된 기관의 관리자 계정을 변경할 수 없습니다.")
    verify_operator(ctx, request, data.current)
    conn = ctx.conn
    if data.action == "revoke":
        if (
            conn.execute(
                "DELETE FROM control.staff_codes WHERE org_id=%s AND id=%s AND login=%s",
                (org_id, data.target, data.login),
            ).rowcount
            != 1
        ):
            raise HTTPException(409, "해당 코드는 이미 사용되었거나 회수되었습니다.")
        amended(ctx, org_id, "admin.revoke_code", data.login)
        return {}
    old = conn.execute(
        "SELECT id,role,site_id,enabled FROM fp.admins WHERE org_id=%s AND login=%s FOR UPDATE",
        (org_id, data.login),
    ).fetchone()
    if data.action == "invite":
        if old or data.target is not None:
            raise HTTPException(409, "이미 등록한 관리자 아이디입니다.")
    elif not old or old["id"] != data.target or not old["enabled"]:
        raise HTTPException(409, "계정 상태를 다시 확인하세요.")
    recovery = data.action == "recovery"
    role = old["role"] if recovery else data.role
    site = old["site_id"] if recovery else data.site_id
    if not role or (role == "owner") != (site is None):
        raise HTTPException(422, "역할과 담당 사업장을 확인하세요.")
    if (
        site
        and not conn.execute(
            """SELECT id FROM fp.workplaces WHERE org_id=%s AND id=%s
       AND enabled AND deleted_at IS NULL""",
            (org_id, site),
        ).fetchone()
    ):
        raise HTTPException(422, "이 기관에서 사용 중인 사업장을 선택하세요.")
    if data.action == "role":
        if (old["role"], old["site_id"]) == (role, site):
            raise HTTPException(409, "현재와 다른 역할이나 사업장을 선택하세요.")
        if (
            old["role"] == "owner"
            and not conn.execute(
                """SELECT 1 FROM fp.admins
                WHERE org_id=%s AND id<>%s AND role='owner' AND enabled""",
                (org_id, old["id"]),
            ).fetchone()
        ):
            raise HTTPException(409, "마지막 조직 관리자의 역할은 변경할 수 없습니다.")
        conn.execute(
            "UPDATE fp.admins SET role=%s,site_id=%s WHERE org_id=%s AND id=%s",
            (role, site, org_id, old["id"]),
        )
        previous = describe_access(ctx, org_id, old["role"], old["site_id"])
        assigned = describe_access(ctx, org_id, role, site)
        amended(ctx, org_id, "admin.role", f"{data.login} · {previous} → {assigned}")
        return {}
    code = secrets.token_urlsafe(24)
    duration = 15 if recovery else 1440
    conn.execute(
        "DELETE FROM control.staff_codes WHERE org_id=%s AND (login=%s OR expires_at<=now())",
        (org_id, data.login),
    )
    record = conn.execute(
        """INSERT INTO control.staff_codes
      (org_id,login,admin_id,issuer,digest,role,site_id,expires_at)
      VALUES(%s,%s,%s,%s,%s,%s,%s,now()+%s*interval '1 minute') RETURNING expires_at""",
        (org_id, data.login, data.target, ctx.id, session_hash(code), role, site, duration),
    ).fetchone()
    account = (
        data.login if recovery else data.login + " · " + describe_access(ctx, org_id, role, site)
    )
    amended(ctx, org_id, "admin." + data.action, account)
    return {"code": code, "expires_at": record["expires_at"]}


class Claim(Data):
    login: Code
    code: str = Field(min_length=1, max_length=100, repr=False)
    password: str = Field(min_length=8, max_length=256, repr=False)


class AdminClaim(Claim):
    organization: Code


@router.post("/admin/activate", status_code=204)
def accept(data: AdminClaim, request: Request):
    tenants.check_origin(request)
    tenant = tenants.tenant(request)
    if (tenant and data.organization != tenant) or not valid_password(data.login, data.password):
        raise HTTPException(422, "기관 주소와 비밀번호를 확인하세요.")
    cfg = request.app.state.settings
    with request.app.state.pool.connection() as conn:
        org = tenants.resolve(conn, data.organization)
        if not org:
            raise HTTPException(400, invalid)
        bind(conn, org)
        contract_for(conn, org)
        bucket = cfg.mac("staff-code", org.bytes + data.login.encode())
        throttle_login(conn, org, bucket)
        person = conn.execute(
            "SELECT fp.accept_staff_code(%s,%s,%s) AS id",
            (data.login, session_hash(data.code.strip()), passwords.hash(data.password)),
        ).fetchone()
        if person["id"]:
            conn.execute(
                "DELETE FROM login_limits WHERE org_id=%s AND bucket IN (%s,%s)",
                (org, bucket, cfg.mac("login", f"{org}/{data.login}".encode())),
            )
            return
    raise HTTPException(400, invalid)


@router.post("/platform/activate", status_code=204)
def rescue(data: Claim, request: Request):
    platform.check_origin(request)
    if not valid_password(data.login, data.password):
        raise HTTPException(422, "아이디와 다른 8자 이상의 비밀번호를 입력하세요.")
    cfg = request.app.state.settings
    with platform.pool(request).connection() as conn:
        op = conn.execute(
            "SELECT id,awaiting_activation FROM control.operators WHERE enabled AND login=%s FOR UPDATE",
            (data.login,),
        ).fetchone()
        bucket = cfg.mac("platform-recovery", op["id"].bytes if op else b"unknown")
        tries = conn.execute(
            """INSERT INTO control.attempts(bucket,attempts,reset_at) VALUES(%s,1,now()+interval '10 minutes')
        ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN control.attempts.reset_at<=now() THEN 1 ELSE control.attempts.attempts+1 END,
        reset_at=CASE WHEN control.attempts.reset_at<=now() THEN excluded.reset_at ELSE control.attempts.reset_at END RETURNING attempts""",
            (bucket,),
        ).fetchone()
        if tries["attempts"] > 8:
            raise HTTPException(429, "잠시 후 다시 시도하세요.")
        proof = session_hash(data.code.strip())
        if op and (
            conn.execute(
                """DELETE FROM control.operator_codes WHERE operator_id=%s AND digest=%s
                AND expires_at>clock_timestamp()""",
                (op["id"], proof),
            ).rowcount
            or conn.execute(
                "SELECT control.use_team_handoff(%s,%s) AS used", (op["id"], proof)
            ).fetchone()["used"]
        ):
            conn.execute(
                "UPDATE control.operators SET password_hash=%s WHERE id=%s",
                (passwords.hash(data.password), op["id"]),
            )
            conn.execute("DELETE FROM control.sessions WHERE operator_id=%s", (op["id"],))
            conn.execute(
                "DELETE FROM control.attempts WHERE bucket IN (%s,%s)",
                (bucket, cfg.mac("platform-login", op["id"].bytes)),
            )
            conn.execute(
                "INSERT INTO control.changes(operator_id,action) VALUES(%s,%s)",
                (
                    op["id"],
                    "operator.joined" if op["awaiting_activation"] else "operator.recovered",
                ),
            )
            return
    raise HTTPException(400, invalid)


def browsers(ctx: Admin | Operator | members.Member, request: Request, handle: UUID | None = None):
    """Select only the active user's sessions. Never serialize a digest."""
    conn = ctx.conn
    if isinstance(ctx, Admin):
        personal(ctx)
        table = "fp.sessions"
        owner = ctx.actor
        digest = session_hash(ctx.token)
        source = """SELECT s.handle,s.digest,s.client,s.last_seen_at,s.started,s.expires_at
            FROM fp.sessions s JOIN fp.organizations o ON o.id=s.org_id AND o.login_epoch=s.login_epoch
            WHERE s.org_id=%s AND s.admin_id=%s AND s.expires_at>now()"""
        params = (ctx.org, owner)
    elif isinstance(ctx, Operator):
        table = "control.sessions"
        owner = ctx.id
        digest = session_hash(request.cookies[platform.COOKIE])
        source = """SELECT handle,digest,client,last_seen_at,started,expires_at FROM control.sessions
            WHERE operator_id=%s AND expires_at>now()"""
        params = (owner,)
    else:
        table = "fp.member_sessions"
        owner = ctx.account
        digest = ctx.digest
        source = (
            """SELECT s.handle,s.digest,s.client,s.last_seen_at,to_timestamp(s.issued_at) AS started,
            to_timestamp(least(s.expires_at,s.issued_at+o.member_hours*3600,p.ends)) AS expires_at
            FROM web_members m """
            + members.LIVE
            + " AND m.id=%(account)s AND m.site_id=%(site)s"
        )
        params = {"org": ctx.org, "account": ctx.account, "site": ctx.site, "now": epoch()}
    if handle:
        conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,398))", (str(owner),))
    rows = conn.execute(
        source + " ORDER BY last_seen_at DESC NULLS LAST,started DESC NULLS LAST,handle", params
    ).fetchall()
    for row in rows:
        row["current"] = hmac.compare_digest(row.pop("digest"), digest)
    if not any(r["current"] for r in rows):
        raise HTTPException(401, "다시 로그인하세요.")
    if not handle:
        return rows
    target = needed(next((r for r in rows if r["handle"] == handle), None))
    if target["current"]:
        raise HTTPException(409, "현재 접속은 로그아웃을 이용하세요.")
    # Table names are constants above. Scope the write again, including the live authorizing session.
    from psycopg import sql

    field = (
        "operator_id"
        if table == "control.sessions"
        else "account_id"
        if table == "fp.member_sessions"
        else "admin_id"
    )
    removed = conn.execute(
        sql.SQL("""DELETE FROM {t} WHERE handle=%s AND {field}=%s
       AND EXISTS(SELECT 1 FROM {t} s WHERE s.{field}=%s AND s.digest=%s)""").format(
            t=sql.Identifier(*table.split(".")), field=sql.Identifier(field)
        ),
        (handle, owner, owner, digest),
    ).rowcount
    if not removed:
        raise HTTPException(409, "접속 상태가 달라졌습니다.")
    if isinstance(ctx, Operator):
        ctx.audit("operator.end_session")
    else:
        ctx.audit(
            "admin.end_session" if isinstance(ctx, Admin) else "member.end_session", ctx.actor
        )


@router.get("/admin/account/sessions")
def admin_list(request: Request, ctx: Admin = Depends(admin)):
    return browsers(ctx, request)


@router.delete("/admin/account/sessions/{handle}", status_code=204)
def admin_end(handle: UUID, request: Request, ctx: Admin = Depends(admin)):
    browsers(ctx, request, handle)


@router.get("/platform/account/sessions")
def operator_list(request: Request, ctx: Operator = Depends(operator)):
    return browsers(ctx, request)


@router.delete("/platform/account/sessions/{handle}", status_code=204)
def operator_end(handle: UUID, request: Request, ctx: Operator = Depends(operator)):
    browsers(ctx, request, handle)


@router.get("/member/account/sessions")
def member_list(request: Request, ctx: members.Member = Depends(members.member)):
    return browsers(ctx, request)


@router.delete("/member/account/sessions/{handle}", status_code=204)
def member_end(handle: UUID, request: Request, ctx: members.Member = Depends(members.member)):
    browsers(ctx, request, handle)
