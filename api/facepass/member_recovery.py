"""Owner-assisted recovery for approved member accounts without a verified email or phone."""

import secrets
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field

from .applications import public_limit
from .auth import Admin, admin, passwords
from .db import Scope, needed
from .member_access import ACTIVE
from .membership import manage, resolve_scope
from .schema import Data, valid_password
from .security import epoch
from .tenants import check_origin

router = APIRouter(tags=["회원 계정 찾기"])
Purpose = Literal["login", "password"]
ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
LIFETIME = 600


class Issue(Data):
    purpose: Purpose
    verified: bool = Field(strict=True)


class Redeem(Data):
    code: str = Field(pattern=r"^(?:[a-zA-Z2-9]{4}[- ]?){3}[a-zA-Z2-9]{4}$", repr=False)


class PasswordReset(Redeem):
    password: str = Field(min_length=8, max_length=256, repr=False)


def digest(ctx: Scope, purpose: Purpose, code: str) -> bytes:
    raw = code.replace("-", "").replace(" ", "").upper().encode()
    return ctx.cfg.mac("member-recovery/" + purpose, ctx.org.bytes + raw)


@router.post("/v1/admin/members/{site}/{ref}/recovery", status_code=201)
def issue(site: UUID, ref: UUID, data: Issue, ctx: Admin = Depends(admin)):
    manage(ctx, site)
    if not data.verified:
        raise HTTPException(422, "회원 본인을 확인한 뒤 발급해 주세요.")
    now = epoch()
    account = needed(
        ctx.conn.execute(
            "SELECT m.user_id,o.login_epoch FROM web_members m "
            + ACTIVE
            + """ AND m.site_id=%(site)s AND m.id=%(ref)s
                FOR SHARE OF w,p,u FOR UPDATE OF m""",
            {"org": ctx.org, "site": site, "ref": ref, "now": now},
        ).fetchone()
    )
    code = "-".join("".join(secrets.choice(ALPHABET) for _ in range(4)) for _ in range(4))
    expires = now + LIFETIME
    ctx.conn.execute(
        """DELETE FROM member_recovery WHERE org_id=%s AND
           (expires_at<=%s OR (site_id,account_id,purpose)=(%s,%s,%s))""",
        (ctx.org, now, site, ref, data.purpose),
    )
    ctx.conn.execute(
        """INSERT INTO member_recovery
           (org_id,site_id,account_id,purpose,digest,expires_at,login_epoch)
           VALUES (%s,%s,%s,%s,%s,%s,%s)""",
        (
            ctx.org,
            site,
            ref,
            data.purpose,
            digest(ctx, data.purpose, code),
            expires,
            account["login_epoch"],
        ),
    )
    ctx.audit("membership.issue_" + data.purpose, account["user_id"], site)
    return {"code": code, "expires_at": expires}


def consume(ctx: Scope, purpose: Purpose, code: str):
    key = digest(ctx, purpose, code)
    # Issuing and consuming use the same account lock. Recheck the digest
    # on DELETE after any wait so two concurrent requests cannot both succeed.
    account = ctx.conn.execute(
        """SELECT m.id,m.login,m.site_id,m.user_id FROM web_members m
           JOIN member_recovery r ON (r.org_id,r.site_id,r.account_id)=(m.org_id,m.site_id,m.id)"""
        + ACTIVE
        + """ AND r.digest=%(key)s AND r.purpose=%(purpose)s
            AND r.login_epoch=o.login_epoch AND r.expires_at>%(now)s
            FOR SHARE OF w,p,u FOR UPDATE OF m""",
        {"org": ctx.org, "now": epoch(), "key": key, "purpose": purpose},
    ).fetchone()
    if not account:
        return None
    used = ctx.conn.execute(
        """DELETE FROM member_recovery WHERE org_id=%s AND account_id=%s
           AND site_id=%s AND digest=%s AND expires_at>%s RETURNING account_id""",
        (ctx.org, account["id"], account["site_id"], key, epoch()),
    ).fetchone()
    return account if used else None


def recover(request: Request, purpose: Purpose, data: Redeem):
    check_origin(request)
    with request.app.state.pool.connection() as conn:
        ctx = resolve_scope(request, conn)
        # One tenant quota independent of usernames and untrusted client IPs.
        public_limit(ctx, ctx.org)
        account = consume(ctx, purpose, data.code)
        if account:
            ctx.actor = account["user_id"]
            login = account["login"]
            if isinstance(data, PasswordReset):
                if not valid_password(login, data.password) or login == data.password.lower():
                    raise HTTPException(422, "비밀번호는 아이디와 다르게 8자 이상 입력해 주세요.")
                conn.execute(
                    """UPDATE web_members SET password_hash=%s
                       WHERE org_id=%s AND site_id=%s AND id=%s""",
                    (passwords.hash(data.password), ctx.org, account["site_id"], account["id"]),
                )
                # Login locks the attempt counter before checking the member.
                # Never wait on an in-flight attempt while holding that member's lock.
                conn.execute(
                    """DELETE FROM login_limits WHERE (org_id,bucket) IN (
                       SELECT org_id,bucket FROM login_limits WHERE org_id=%s AND bucket=ANY(%s)
                       FOR UPDATE SKIP LOCKED)""",
                    (
                        ctx.org,
                        [
                            ctx.cfg.mac(kind, ctx.org.bytes + login.encode())
                            for kind in ("member-login", "kiosk-login")
                        ],
                    ),
                )
                ctx.audit("member.password_reset", ctx.actor, account["site_id"])
                return None
            ctx.audit("member.login_lookup", ctx.actor, account["site_id"])
            return {"login": login}
    # Commit the rate limit even when the submitted code did not match.
    raise HTTPException(400, "코드가 올바르지 않거나 만료되었습니다. 용도와 코드를 확인해 주세요.")


@router.post("/v1/member/recovery/login")
def find_login(data: Redeem, request: Request):
    return recover(request, "login", data)


@router.post("/v1/member/recovery/password", status_code=204)
def reset_password(data: PasswordReset, request: Request):
    recover(request, "password", data)
