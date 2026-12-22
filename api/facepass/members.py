"""Member sessions and personal application history on the registered tenant host."""

import hmac
import secrets
from dataclasses import dataclass
from uuid import UUID

from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from psycopg import Connection
from pydantic import Field

from . import applications, booking_rules
from .auth import dummy, passwords, session_hash
from .db import Scope, bind, connection, needed
from .membership import PENDING_SECONDS, resolve_scope
from .schema import Code, Data
from .security import epoch
from .tenants import check_origin

router = APIRouter(prefix="/v1/member", tags=["회원 웹"])
COOKIE = "mvpass_member"


class Credentials(Data):
    login: Code
    password: str = Field(min_length=1, max_length=256, repr=False)


@dataclass
class Member(Scope):
    account: UUID
    digest: bytes
    name: str
    site_name: str
    intake: bool
    expires: int

    def summary(self):
        return {
            "name": self.name,
            "site": self.site_name,
            "csrf": self.cfg.mac("member-csrf", self.digest).hex(),
            "qr": self.contract.has("qr"),
            "kinds": self.contract.kinds if self.intake else [],
            "expires_at": self.expires,
        }


# All three paths (sign-in, authenticated requests and signed QR scans) re-evaluate
# the site, person, entitlement window and institution session generation.
ACTIVE = """
    JOIN organizations o ON o.id=m.org_id
    JOIN users u ON (u.org_id,u.id)=(m.org_id,m.user_id)
    JOIN workplaces w ON (w.org_id,w.id)=(m.org_id,m.site_id)
    JOIN access_permissions p ON (p.org_id,p.site_id,p.user_id)=(m.org_id,m.site_id,m.user_id)
    WHERE o.enabled AND u.enabled AND w.enabled AND w.deleted_at IS NULL AND p.enabled
    AND p.starts<=%(now)s AND p.ends>%(now)s AND m.org_id=%(org)s
"""

LIVE = (
    """ JOIN member_sessions s ON
    (s.org_id,s.site_id,s.account_id)=(m.org_id,m.site_id,m.id)
    """
    + ACTIVE
    + """
    AND s.login_epoch=o.login_epoch AND s.expires_at>%(now)s
    AND s.issued_at+o.member_hours*3600>%(now)s
"""
)


def session(ctx: Scope, digest: bytes) -> Member:
    row = ctx.conn.execute(
        """SELECT u.id,u.name,m.id AS account,w.id AS site_id,w.name AS site_name,w.member_intake,
              least(s.expires_at,s.issued_at+o.member_hours*3600,p.ends) AS expires
           FROM web_members m """
        + LIVE
        + """ AND s.digest=%(digest)s FOR SHARE OF w,p,u,m""",
        {"org": ctx.org, "now": epoch(), "digest": digest},
    ).fetchone()
    if not row:
        raise HTTPException(401, "회원으로 다시 로그인해 주세요.")
    bind(ctx.conn, ctx.org, row["site_id"])
    return Member(
        ctx.conn,
        ctx.cfg,
        ctx.org,
        row["id"],
        row["site_id"],
        row["account"],
        digest,
        row["name"],
        row["site_name"],
        row["member_intake"] and ctx.contract.has("online"),
        row["expires"],
        contract=ctx.contract,
    )


def member(request: Request, conn: Connection = Depends(connection, scope="function")):
    ctx = resolve_scope(request, conn)
    raw = request.cookies.get(COOKIE, "")
    if not raw:
        raise HTTPException(401, "회원 로그인이 필요합니다.")
    current = session(ctx, session_hash(raw))
    if request.method not in ("HEAD", "GET"):
        check_origin(request)
        if not hmac.compare_digest(
            request.headers.get("x-csrf", "").encode(), current.summary()["csrf"].encode()
        ):
            raise HTTPException(403, "회원 화면을 다시 열어 주세요.")
    return current


def throttle(ctx: Scope, bucket: bytes):
    ctx.conn.execute("DELETE FROM login_limits WHERE org_id=%s AND reset_at<=now()", (ctx.org,))
    n = ctx.conn.execute(
        """INSERT INTO login_limits(org_id,bucket,attempts,reset_at)
        VALUES(%s,%s,1,now()+interval '10 minutes')
        ON CONFLICT(org_id,bucket) DO UPDATE SET attempts=login_limits.attempts+1
        RETURNING attempts""",
        (ctx.org, bucket),
    ).fetchone()["attempts"]
    if n > 8:
        raise HTTPException(429, "로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.")


@router.post("/login")
def login(data: Credentials, request: Request, response: Response):
    check_origin(request)
    now = epoch()
    with request.app.state.pool.connection() as conn:
        ctx = resolve_scope(request, conn)
        key = data.login.lower()
        bucket = ctx.cfg.mac("member-login", ctx.org.bytes + key.encode())
        throttle(ctx, bucket)
        account = conn.execute(
            """SELECT id,password_hash,user_id,requested_at FROM web_members
               WHERE org_id=%s AND login=%s""",
            (ctx.org, key),
        ).fetchone()
        try:
            verified = passwords.verify(
                account["password_hash"] if account else dummy, data.password
            )
        except VerificationError:
            verified = False
        if account and verified:
            conn.execute(
                "DELETE FROM login_limits WHERE org_id=%s AND bucket=%s", (ctx.org, bucket)
            )
            if not account["user_id"] and account["requested_at"] > now - PENDING_SECONDS:
                raise HTTPException(
                    403, "관리자가 가입 신청을 확인하고 있습니다. 승인 후 로그인해 주세요."
                )
            current = conn.execute(
                "SELECT m.site_id,o.login_epoch FROM web_members m "
                + ACTIVE
                + " AND m.id=%(account)s FOR SHARE OF w,p,u,m",
                {"org": ctx.org, "now": now, "account": account["id"]},
            ).fetchone()
            if current:
                raw = secrets.token_urlsafe(32)
                digest = session_hash(raw)
                lifetime = ctx.contract.member_hours * 3600
                previous = session_hash(request.cookies.get(COOKIE, ""))
                conn.execute(
                    "DELETE FROM member_sessions WHERE org_id=%s AND (expires_at<=%s OR digest=%s)",
                    (ctx.org, now, previous),
                )
                conn.execute(
                    """INSERT INTO member_sessions(org_id,site_id,account_id,digest,issued_at,expires_at,login_epoch)
                       VALUES(%s,%s,%s,%s,%s,%s,%s)""",
                    (
                        ctx.org,
                        current["site_id"],
                        account["id"],
                        digest,
                        now,
                        now + lifetime,
                        current["login_epoch"],
                    ),
                )
                person = session(ctx, digest)
                person.audit("member.login", person.actor)
                response.set_cookie(
                    COOKIE,
                    raw,
                    httponly=True,
                    samesite="strict",
                    path="/v1/member",
                    secure=ctx.cfg.origin.startswith("https://"),
                    max_age=lifetime,
                )
                return person.summary()
    # Commit failed attempts before returning the error.
    raise HTTPException(401, "아이디와 비밀번호 또는 회원 이용 기간을 확인해 주세요.")


@router.get("/session")
def resume(request: Request, conn: Connection = Depends(connection, scope="function")):
    if not request.cookies.get(COOKIE):
        return None
    try:
        return member(request, conn).summary()
    except HTTPException as exc:
        if exc.status_code == 401:
            return None
        raise


@router.get("/me")
def me(ctx: Member = Depends(member)):
    return ctx.summary()


@router.post("/logout", status_code=204)
def logout(response: Response, ctx: Member = Depends(member)):
    ctx.conn.execute(
        "DELETE FROM member_sessions WHERE org_id=%s AND digest=%s", (ctx.org, ctx.digest)
    )
    ctx.audit("member.logout", ctx.actor)
    response.delete_cookie(
        COOKIE,
        path="/v1/member",
        secure=ctx.cfg.origin.startswith("https://"),
        httponly=True,
        samesite="strict",
    )


def online(ctx: Member = Depends(member)):
    if not ctx.intake:
        raise HTTPException(403, "현재 회원 웹 신청을 받지 않습니다.")
    return ctx


@router.get("/catalog")
def catalog(ctx: Member = Depends(online)):
    return applications.available(ctx)


@router.post("/slots")
def slots(data: booking_rules.Schedule, ctx: Member = Depends(online)):
    return booking_rules.schedule(ctx, ctx.site, data)


@router.post("/applications", status_code=201)
def apply(data: applications.Submission, ctx: Member = Depends(online)):
    if data.contact.name and data.contact.name != ctx.name:
        raise HTTPException(422, "회원 본인 이름으로 신청해 주세요.")
    return applications.submit(ctx, ctx.site, data, "member", member=ctx.actor)


@router.get("/applications")
def history(offset: int = Query(0, ge=0, le=100000), ctx: Member = Depends(member)):
    now = epoch()
    rows = ctx.conn.execute(
        """SELECT a.*,count(*) OVER() AS total FROM applications a WHERE org_id=%s AND site_id=%s
           AND member_user=%s AND kind=ANY(%s) ORDER BY submitted_at DESC,id DESC LIMIT 20 OFFSET %s""",
        (ctx.org, ctx.site, ctx.actor, ctx.contract.kinds, offset),
    ).fetchall()
    return {
        "items": [applications.summary(r, now) for r in rows],
        "total": rows[0]["total"] if rows else 0,
    }


@router.post("/applications/{ref}/cancel")
def cancel(ref: UUID, ctx: Member = Depends(member)):
    row = needed(
        ctx.conn.execute(
            """SELECT * FROM applications WHERE org_id=%s AND site_id=%s
            AND member_user=%s AND id=%s FOR UPDATE""",
            (ctx.org, ctx.site, ctx.actor, ref),
        ).fetchone()
    )
    ctx.contract.require(row["kind"])
    if applications.status(row, epoch()) == "canceled":
        return applications.summary(row, epoch())
    return applications.transition(ctx, row, "cancel", public=True)
