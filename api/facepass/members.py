"""Member sessions and personal application history on the registered tenant host."""

import hmac
import secrets
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from psycopg import Connection
from pydantic import Field

from . import applications, booking_rules, center_members, center_spaces, room_members, room_party
from .auth import client_name, dummy, passwords, session_hash
from .db import Scope, bind, connection, needed
from .member_access import ACTIVE, LIVE
from .membership import enrich, resolve_scope
from .schema import Code, Data, valid_password
from .security import epoch
from .tenants import check_origin

router = APIRouter(prefix="/v1/member", tags=["회원 웹"])
COOKIE = "mvpass_member"


class Credentials(Data):
    login: Code
    password: str = Field(min_length=1, max_length=256, repr=False)


class MemberLogin(Credentials):
    auto_login: bool = Field(default=True, strict=True)


def browser_token(auto_login: bool) -> str:
    # Bind the session-only choice to the full random token already hashed by
    # the server. This survives OAuth redirects and rotations without another
    # cookie. Previous, unprefixed tokens retain their original lifetime.
    return ("" if auto_login else "s.") + secrets.token_urlsafe(32)


def keeps_login(request: Request, cookie: str = COOKIE) -> bool:
    return not request.cookies.get(cookie, "").startswith("s.")


@dataclass
class Member(Scope):
    account: UUID
    digest: bytes
    name: str
    site_name: str
    intake: bool
    expires: int

    def csrf(self):
        return self.cfg.mac("member-csrf", self.digest).hex()

    def summary(self):
        has_party = (
            self.contract.has("room")
            and self.contract.has("room_rules")
            and not self.contract.has("facility_visit")
            and bool(
                self.conn.execute(
                    """SELECT 1 FROM booking_rules WHERE org_id=%s AND site_id=%s
             AND settings->'roster'->>'mode' IN ('mixed','members') LIMIT 1""",
                    (self.org, self.site),
                ).fetchone()
            )
        )
        return {
            **({"room_companions": True} if has_party else {}),
            "name": self.name,
            **self.contract.portal(),
            **({"site_id": self.site} if self.contract.portal() else {}),
            "site": self.site_name,
            "csrf": self.csrf(),
            "qr": self.contract.has("qr"),
            "clubs": self.contract.has("clubs"),
            "kinds": self.contract.kinds if self.intake else [],
            "history_kinds": self.contract.kinds,
            "visit_purposes": self.contract.purposes,
            "expires_at": self.expires,
        }


def session(ctx: Scope, digest: bytes, *, change_password: bool = False) -> Member:
    # Take the write lock up front so two password changes cannot both hold
    # share locks and block each other trying to upgrade them.
    account_lock = " FOR UPDATE OF m" if change_password else ",m"
    row = ctx.conn.execute(
        """SELECT u.id,u.name,m.id AS account,w.id AS site_id,w.name AS site_name,w.member_intake,
              least(s.expires_at,s.issued_at+o.member_hours*3600,p.ends) AS expires
           FROM web_members m """
        + LIVE
        + " AND s.digest=%(digest)s FOR SHARE OF w,p,u"
        + account_lock,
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
    return _signed_in(request, conn)


def _signed_in(request: Request, conn: Connection, *, change_password: bool = False) -> Member:
    ctx = resolve_scope(request, conn)
    raw = request.cookies.get(COOKIE, "")
    if not raw:
        raise HTTPException(401, "회원 로그인이 필요합니다.")
    current = session(ctx, session_hash(raw), change_password=change_password)
    if request.method not in ("HEAD", "GET"):
        check_origin(request)
        if not hmac.compare_digest(
            request.headers.get("x-csrf", "").encode(), current.csrf().encode()
        ):
            raise HTTPException(403, "회원 화면을 다시 열어 주세요.")
    if request.method == "GET":
        conn.execute(
            """UPDATE member_sessions SET last_seen_at=now()
            WHERE org_id=%s AND digest=%s
            AND (last_seen_at IS NULL OR last_seen_at < now()-interval '1 minute')""",
            (ctx.org, current.digest),
        )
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


def authenticate(ctx: Scope, data: Credentials):
    key = data.login.lower()
    bucket = ctx.cfg.mac("member-login", ctx.org.bytes + key.encode())
    throttle(ctx, bucket)
    account = ctx.conn.execute(
        """SELECT id,password_hash,user_id,requested_at,pending_days FROM web_members
           WHERE org_id=%s AND login=%s""",
        (ctx.org, key),
    ).fetchone()
    try:
        verified = passwords.verify(account["password_hash"] if account else dummy, data.password)
    except VerificationError:
        verified = False
    if not account or not verified:
        return None
    ctx.conn.execute("DELETE FROM login_limits WHERE org_id=%s AND bucket=%s", (ctx.org, bucket))
    if (
        not account["user_id"]
        and account["requested_at"] > epoch() - account["pending_days"] * 86400
    ):
        raise HTTPException(403, "관리자가 가입 신청을 확인하고 있습니다. 승인 후 로그인해 주세요.")
    return account


def issue_session(
    ctx: Scope,
    request: Request,
    response: Response,
    account_id: UUID,
    *,
    auto_login: bool,
    verified: str | None = None,
    provider: str | None = None,
    revision: int | None = None,
) -> Member:
    # Hold the account lock until the new session is committed, and reject a
    # password that changed between Argon2 verification and this transaction.
    if (verified is None) == (provider is None):
        raise ValueError("exactly one credential is required")
    now = epoch()
    current = ctx.conn.execute(
        "SELECT m.site_id,o.login_epoch,o.oauth_epoch FROM web_members m "
        + ACTIVE
        + """ AND m.id=%(account)s AND (%(verified)s::text IS NULL OR m.password_hash=%(verified)s)
            FOR SHARE OF w,p,u,m""",
        {"org": ctx.org, "now": now, "account": account_id, "verified": verified},
    ).fetchone()
    if not current:
        if provider:
            raise HTTPException(403, "가입 승인 상태와 회원 이용 기간을 확인해 주세요.")
        raise HTTPException(401, "아이디와 비밀번호 또는 회원 이용 기간을 확인해 주세요.")
    raw = browser_token(auto_login)
    digest = session_hash(raw)
    lifetime = ctx.contract.member_hours * 3600
    previous = session_hash(request.cookies.get(COOKIE, ""))
    ctx.conn.execute(
        "DELETE FROM member_sessions WHERE org_id=%s AND (expires_at<=%s OR digest=%s)",
        (ctx.org, now, previous),
    )
    ctx.conn.execute(
        """INSERT INTO member_sessions(org_id,site_id,account_id,digest,issued_at,expires_at,
            login_epoch,oauth_provider,oauth_revision,oauth_epoch,client)
           VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            ctx.org,
            current["site_id"],
            account_id,
            digest,
            now,
            now + lifetime,
            current["login_epoch"],
            provider,
            revision,
            current["oauth_epoch"] if provider else None,
            client_name(request),
        ),
    )
    person = session(ctx, digest)
    person.audit("member.login" if not provider else f"member.login.{provider}", person.actor)
    response.set_cookie(
        COOKIE,
        raw,
        httponly=True,
        samesite="strict",
        path="/v1/member",
        secure=ctx.cfg.origin.startswith("https://"),
        max_age=max(0, person.expires - epoch()) if auto_login else None,
    )
    return person


@router.post("/login")
def login(data: MemberLogin, request: Request, response: Response):
    check_origin(request)
    with request.app.state.pool.connection() as conn:
        ctx = resolve_scope(request, conn)
        account = authenticate(ctx, data)
        if account:
            return issue_session(
                ctx,
                request,
                response,
                account["id"],
                verified=account["password_hash"],
                auto_login=data.auto_login,
            ).summary()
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


@router.get("/home")
def member_home(
    request: Request, response: Response, conn: Connection = Depends(connection, scope="function")
):
    """Keep the public directory anonymous and the session inside the member cookie path."""
    home = applications.tenant_home(request, conn)
    response.headers["Vary"] = "Cookie"
    return {"home": home, "session": resume(request, conn) if home.get("member") else None}


@router.get("/me")
def me(ctx: Member = Depends(member)):
    return ctx.summary()


@router.get("/profile")
def profile(ctx: Member = Depends(member)):
    ctx.contract.require(center_members.CENTER)
    return center_members.for_member(ctx)


@router.post("/profile")
def complete_profile(data: center_members.Profile, ctx: Member = Depends(member)):
    return enrich(ctx, ctx.account, ctx.name, data)


@router.post("/residency")
def residency(data: center_members.Residency, ctx: Member = Depends(member)):
    return center_members.update_residency(ctx, data)


class Withdrawal(Credentials):
    agree: bool = Field(strict=True)


@router.post("/withdraw", status_code=204)
def withdraw(data: Withdrawal, response: Response, ctx: Member = Depends(member)):
    ctx.contract.require(center_members.CENTER)
    if not data.agree:
        raise HTTPException(422, "회원 탈퇴 및 정보 처리 안내를 확인해 주세요.")
    bucket = ctx.cfg.mac("withdraw-check", ctx.org.bytes + ctx.account.bytes)
    throttle(ctx, bucket)
    account = needed(
        ctx.conn.execute(
            """SELECT login,password_hash FROM web_members
           WHERE org_id=%s AND site_id=%s AND id=%s AND user_id=%s FOR UPDATE""",
            (ctx.org, ctx.site, ctx.account, ctx.actor),
        ).fetchone()
    )
    try:
        verified = passwords.verify(account["password_hash"], data.password)
    except VerificationError:
        verified = False
    if not verified or account["login"] != data.login.lower():
        # Return normally so the failed attempt is counted when the scope commits.
        return JSONResponse(
            {"detail": "본인 계정의 아이디와 비밀번호를 확인해 주세요."}, status_code=403
        )
    center_members.withdraw(ctx, ctx.site, ctx.actor)
    clear_cookie(ctx, response)


def clear_cookie(ctx: Member, response: Response):
    response.delete_cookie(
        COOKIE,
        path="/v1/member",
        secure=ctx.cfg.origin.startswith("https://"),
        httponly=True,
        samesite="strict",
    )


class PasswordChange(Data):
    current: str = Field(min_length=1, max_length=256, repr=False)
    password: str = Field(min_length=8, max_length=256, repr=False)


@router.put("/password", status_code=204)
def change_password(
    data: PasswordChange,
    request: Request,
    response: Response,
    conn: Connection = Depends(connection, scope="function"),
):
    ctx = _signed_in(request, conn, change_password=True)
    # Re-read the issuing session after the account lock. Another change may
    # have revoked it while this request waited for that same account.
    account = conn.execute(
        """SELECT m.login,m.password_hash FROM web_members m """
        + LIVE
        + """ AND m.site_id=%(site)s AND m.id=%(account)s AND m.user_id=%(actor)s
             AND s.digest=%(digest)s""",
        {
            "org": ctx.org,
            "site": ctx.site,
            "account": ctx.account,
            "actor": ctx.actor,
            "digest": ctx.digest,
            "now": epoch(),
        },
    ).fetchone()
    if not account:
        raise HTTPException(401, "회원으로 다시 로그인해 주세요.")
    login = account["login"]
    if (
        not valid_password(login, data.password)
        or data.password.lower() == login
        or data.current == data.password
    ):
        raise HTTPException(422, "아이디와 현재 비밀번호를 제외한 8자 이상을 입력해 주세요.")
    bucket = ctx.cfg.mac("member-password", ctx.org.bytes + ctx.account.bytes)
    throttle(ctx, bucket)
    try:
        passwords.verify(account["password_hash"], data.current)
    except VerificationError:
        # Return normally so the failed attempt counter is committed.
        return JSONResponse({"detail": "현재 비밀번호를 확인해 주세요."}, status_code=403)
    updated = passwords.hash(data.password)
    now = epoch()
    if (
        now >= ctx.expires
        or not conn.execute(
            """DELETE FROM member_sessions WHERE org_id=%s AND site_id=%s AND account_id=%s
           AND digest=%s AND expires_at>%s RETURNING account_id""",
            (ctx.org, ctx.site, ctx.account, ctx.digest, now),
        ).fetchone()
    ):
        raise HTTPException(401, "회원으로 다시 로그인해 주세요.")
    # The same database trigger as assisted recovery invalidates all remaining
    # web sessions, QR passes, kiosk member grants and unused recovery codes.
    conn.execute(
        """UPDATE web_members SET password_hash=%s
           WHERE org_id=%s AND site_id=%s AND id=%s AND user_id=%s""",
        (updated, ctx.org, ctx.site, ctx.account, ctx.actor),
    )
    conn.execute("DELETE FROM login_limits WHERE org_id=%s AND bucket=%s", (ctx.org, bucket))
    ctx.audit("member.password_changed", ctx.actor, ctx.site)
    clear_cookie(ctx, response)


@router.post("/logout", status_code=204)
def logout(response: Response, ctx: Member = Depends(member)):
    ctx.conn.execute(
        "DELETE FROM member_sessions WHERE org_id=%s AND digest=%s", (ctx.org, ctx.digest)
    )
    ctx.audit("member.logout", ctx.actor)
    clear_cookie(ctx, response)


def online(ctx: Member = Depends(member)):
    if not ctx.intake:
        raise HTTPException(403, "현재 회원 웹 신청을 받지 않습니다.")
    return ctx


@router.get("/catalog")
def catalog(ctx: Member = Depends(online)):
    return applications.available(ctx)


@router.post("/slots")
def slots(data: booking_rules.Schedule, ctx: Member = Depends(online)):
    return booking_rules.schedule(ctx, ctx.site, data, source="member", member=ctx.actor)


@router.get("/companion-rooms")
def companion_rooms(ctx: Member = Depends(member)):
    # Member intake need not be enabled when a guest applies on a terminal.
    if ctx.contract.has("facility_visit") or not all(
        ctx.contract.has(key) for key in ("room", "room_rules", "member")
    ):
        return {"items": []}
    rooms = ctx.conn.execute(
        """SELECT id,name,kind FROM resources
        WHERE org_id=%s AND site_id=%s AND kind='room' AND enabled AND NOT archived
        ORDER BY name,id""",
        (ctx.org, ctx.site),
    ).fetchall()
    booking_rules.describe(ctx, ctx.site, rooms)
    return {
        "items": [
            {"id": r["id"], "name": r["name"], "count_quota": roster["count_quota"]}
            for r in rooms
            if (roster := r.get("booking", {}).get("roster")) and roster["mode"] != "simple"
        ]
    }


@router.post("/companion-pass")
def companion_pass(data: room_party.Consent, ctx: Member = Depends(member)):
    ctx.contract.require("member", "room", "room_rules")
    applications.public_limit(ctx, ctx.site)
    room = booking_rules.room(ctx, ctx.site, data.resource_id, enabled=True)
    rules = booking_rules.effective(ctx, ctx.site, room["id"])
    if not rules or not rules.roster or "member" not in rules.roster.methods(data.role):
        raise HTTPException(409, "이 공간에서는 회원 참여 번호를 사용하지 않습니다.")
    return room_members.issue(
        ctx, ctx.account, ctx.digest, data, epoch(), ctx.expires, rules.roster
    )


@router.delete("/companion-pass/{room}", status_code=204)
def revoke_companion_pass(room: UUID, ctx: Member = Depends(member)):
    ctx.conn.execute(
        "DELETE FROM room_invitations WHERE org_id=%s AND site_id=%s AND account_id=%s AND resource_id=%s AND session_digest=%s",
        (ctx.org, ctx.site, ctx.account, room, ctx.digest),
    )
    ctx.audit("room.party_revoked", room, ctx.site)


@router.post("/party")
def confirm_party(data: center_spaces.Party, ctx: Member = Depends(online)):
    ctx.contract.require("facility_visit", "room")
    applications.public_limit(ctx, ctx.site)
    try:
        rows = center_spaces.by_numbers(ctx, ctx.site, epoch(), ctx.actor, data)
    except HTTPException as exc:
        # Record a failed exact-match attempt; no account enumeration.
        return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
    return {"attendees": center_spaces.public_list(rows)}


@router.post("/applications", status_code=201)
def apply(data: applications.Submission, ctx: Member = Depends(online)):
    if data.contact.name and data.contact.name != ctx.name:
        raise HTTPException(422, "회원 본인 이름으로 신청해 주세요.")
    if data.kind == "room" and ctx.contract.has("facility_visit"):
        # Keep the failed lookup quota, never a partial booking.
        try:
            with ctx.conn.transaction():
                return applications.submit(ctx, ctx.site, data, "member", member=ctx.actor)
        except HTTPException as exc:
            applications.public_limit(ctx, ctx.site)
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
    return applications.submit(ctx, ctx.site, data, "member", member=ctx.actor)


@router.get("/applications")
def history(
    offset: int = Query(0, ge=0, le=100000),
    group: Literal["all", "open", "past", "canceled"] = "all",
    kind: applications.Kind | None = None,
    search: str = Query("", max_length=80),
    ctx: Member = Depends(member),
):
    # Resolve time-dependent states before paginating, not just on the visible page.
    now = epoch()
    rows = ctx.conn.execute(
        """SELECT filtered.*,count(*) OVER() AS total FROM (
           SELECT a.*, CASE
              WHEN state IN ('canceled','declined') THEN 'canceled'
              WHEN state='in_use' THEN 'open'
              WHEN state IN ('approved','pending') AND ends>%(now)s
                 AND (deadline IS NULL OR deadline>%(now)s)
                 AND (state<>'approved' OR pickup_until IS NULL OR pickup_until>%(now)s) THEN 'open'
              ELSE 'past' END AS period
           FROM applications a WHERE org_id=%(org)s AND site_id=%(site)s
           AND member_user=%(actor)s AND kind=ANY(%(kinds)s)
           AND (%(search)s='' OR strpos(lower(concat_ws(' ',resource_name,event_name,event_location)),
                 lower(%(search)s))>0)
           ) AS filtered
           WHERE %(period)s='all' OR period=%(period)s
           ORDER BY CASE WHEN %(period)s='open' THEN starts END ASC,
                    submitted_at DESC,id DESC LIMIT 20 OFFSET %(offset)s""",
        {
            "org": ctx.org,
            "site": ctx.site,
            "actor": ctx.actor,
            "now": now,
            "kinds": [k for k in ctx.contract.kinds if kind is None or kind == k],
            "period": group,
            "search": search.strip(),
            "offset": offset,
        },
    ).fetchall()
    return {
        "items": [applications.summary(r, now, ctx) for r in rows],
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
