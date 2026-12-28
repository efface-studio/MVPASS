"""A single redirect address per provider, with browser and organization bound redemption."""

import base64
import os
import secrets
from typing import Literal
from uuid import UUID, uuid4

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from psycopg import Connection
from pydantic import Field

from . import members, membership, oauth_providers, tenants
from .applications import public_limit
from .auth import session_hash
from .db import Scope, bind, connection
from .features import contract_for
from .oauth_clients import PROVIDERS, Provider, client
from .schema import Data
from .security import Settings, canonical, epoch

router = APIRouter(prefix="/v1/member/oauth", tags=["기관 회원 간편 로그인"])
BROWSER = "__Host-mvpass_social"
EXPIRED = "로그인 요청이 만료됐습니다. 처음부터 다시 시도해 주세요."
CONFLICT = "이미 연결된 계정이 있습니다. 내 정보에서 연결 상태를 확인해 주세요."


class Ticket(Data):
    ticket: str = Field(pattern=r"^[a-zA-Z0-9_-]{43}$", repr=False)


class Agreed(Ticket):
    consent: Literal["member-social-v1"]


class Connect(Agreed):
    password: str = Field(min_length=1, max_length=256, repr=False)
    login: str | None = Field(None, pattern=r"^[a-zA-Z0-9._-]{1,64}$")
    auto_login: bool | None = Field(default=None, strict=True)


class Register(Agreed):
    signup: membership.Signup


class Confirm(Data):
    password: str = Field(min_length=1, max_length=256, repr=False)


def current(request: Request, conn: Connection):
    if not request.cookies.get(members.COOKIE):
        return None
    try:
        return members.member(request, conn)
    except HTTPException as exc:
        if exc.status_code != 401:
            raise
        return None


@router.get("")
def options(request: Request, conn: Connection = Depends(connection, scope="function")):
    ctx = membership.resolve_scope(request, conn)
    enabled = []
    if ctx.cfg.tenant_domain and request.app.state.control is not None:
        configured = {r["provider"] for r in conn.execute("SELECT provider FROM oauth_available")}
        enabled = [p for p in PROVIDERS if p in configured and ctx.contract.has("oauth_" + p)]
    person = current(request, conn)
    linked = []
    if person:
        linked = [
            r["provider"]
            for r in conn.execute(
                """SELECT provider FROM member_identities
            WHERE org_id=%s AND site_id=%s AND account_id=%s ORDER BY provider""",
                (ctx.org, person.site, person.account),
            )
        ]
    return {"enabled": enabled, "linked": linked}


def save(ctx: Scope, stage: str, proof: str, flow: dict, seconds: int):
    ctx.conn.execute(
        """INSERT INTO member_oauth_flows
         (org_id,digest,stage,provider,browser,owner_digest,org_revision,client_revision,expires_at,subject)
         VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            ctx.org,
            session_hash(proof),
            stage,
            flow["provider"],
            flow["browser"],
            flow["owner_digest"],
            ctx.contract.revision,
            flow["client_revision"],
            epoch() + seconds,
            flow.get("subject"),
        ),
    )


def take(ctx: Scope, stage: str, proof: str, *, browser: bytes | None = None):
    row = ctx.conn.execute(
        """DELETE FROM member_oauth_flows f
        WHERE f.org_id=%s AND digest=%s AND stage=%s AND expires_at>%s AND org_revision=%s
        AND (%s::bytea IS NULL OR browser=%s) AND EXISTS (SELECT 1 FROM oauth_available a
            WHERE a.provider=f.provider AND a.revision=f.client_revision)
        RETURNING provider,browser,owner_digest,client_revision,subject,expires_at""",
        (ctx.org, session_hash(proof), stage, epoch(), ctx.contract.revision, browser, browser),
    ).fetchone()
    if not row:
        raise HTTPException(400, EXPIRED)
    ctx.contract.require("member", "oauth_" + row["provider"])
    return row


def state_box(cfg: Settings):
    return AESGCM(cfg.derive("member-state/v1"))


@router.post("/{provider}/start")
def start(
    provider: Provider,
    request: Request,
    response: Response,
    auto_login: bool = Body(default=True, embed=True, strict=True),
    conn: Connection = Depends(connection, scope="function"),
):
    tenants.check_origin(request)
    ctx = membership.resolve_scope(request, conn)
    ctx.contract.require("oauth_" + provider)
    slug = tenants.tenant(request)
    if not slug:
        raise HTTPException(404, "기관 웹에서 간편 로그인을 시작해 주세요.")
    person = current(request, conn)
    app = client(request, provider)
    public_limit(ctx, ctx.org)
    # The only state sent to a provider is an opaque, authenticated routing hint.
    nonce = os.urandom(12)
    state = oauth_providers.encoded(
        nonce + state_box(ctx.cfg).encrypt(nonce, slug.encode(), provider.encode())
    )
    browser = members.browser_token(members.keeps_login(request) if person else auto_login)
    save(
        ctx,
        "state",
        state,
        {
            "provider": provider,
            "browser": session_hash(browser),
            "owner_digest": person.digest if person else None,
            "client_revision": app.revision,
        },
        600,
    )
    response.set_cookie(
        BROWSER, browser, secure=True, httponly=True, samesite="lax", path="/", max_age=1800
    )
    return {"url": oauth_providers.authorize(ctx.cfg, app, state)}


def destination(cfg: Settings, provider: Provider, state: str):
    if not 38 <= len(state) <= 128:
        return None
    try:
        raw = base64.b64decode(state + "=" * (-len(state) % 4), altchars=b"-_", validate=True)
        slug = state_box(cfg).decrypt(raw[:12], raw[12:], provider.encode()).decode("ascii")
        if tenants.address(slug) == slug:
            return slug
    except (ValueError, InvalidTag):
        pass
    return None


def scope(conn: Connection, cfg: Settings, slug: str, provider: Provider) -> Scope:
    org = tenants.resolve(conn, slug)
    if not org:
        raise HTTPException(404, EXPIRED)
    bind(conn, org)
    policy = contract_for(conn, org)
    policy.require("member", "oauth_" + provider)
    if tenants.resolve(conn, slug) != org:
        raise HTTPException(404, EXPIRED)
    return Scope(conn, cfg, org, org, None, contract=policy)


@router.get("/{provider}/callback")
def callback(provider: Provider, request: Request):
    cfg = request.app.state.settings
    if not cfg.tenant_domain or request.headers.get("host", "").lower() != cfg.tenant_domain:
        raise HTTPException(404, "로그인 주소를 확인해 주세요.")
    query = request.query_params
    state = query.get("state", "")
    slug = destination(cfg, provider, state)
    if not slug or len(query.getlist("state")) != 1:
        # The public callback has a dedicated sign-in recovery page at the gateway.
        raise HTTPException(
            400, "로그인 요청을 확인할 수 없습니다. 기관 페이지에서 다시 시도해 주세요."
        )
    target = f"https://{slug}.{cfg.tenant_domain}/#oauth="
    pool = request.app.state.pool
    try:
        # Commit the one-use state first. No pool connection spans external I/O.
        with pool.connection() as conn:
            ctx = scope(conn, cfg, slug, provider)
            flow = take(ctx, "state", state)
            org, revision = ctx.org, ctx.contract.revision
        if "error" in query:
            return RedirectResponse(target + "cancelled", 303)
        code = query.get("code", "")
        app = client(request, provider)
        if (
            flow["provider"] != provider
            or flow["client_revision"] != app.revision
            or len(query.getlist("code")) != 1
            or not 1 <= len(code) <= 4096
            or not code.isascii()
            or not code.isprintable()
        ):
            return RedirectResponse(target + "failed", 303)
        subject = oauth_providers.identity(cfg, app, code, state)
        flow["subject"] = cfg.mac(
            "member-identity/v1", canonical([str(org), provider, app.key, subject])
        )
        with pool.connection() as conn:
            ctx = scope(conn, cfg, slug, provider)
            if (ctx.org, ctx.contract.revision) != (org, revision):
                return RedirectResponse(target + "failed", 303)
            ticket = secrets.token_urlsafe(32)
            save(ctx, "handoff", ticket, flow, 90)
        # A URL fragment never enters access logs. It is useless without the
        # initiating host's HTTP-only cookie and must be redeemed by a same-origin POST.
        return RedirectResponse(target + ticket, 303)
    except (HTTPException, oauth_providers.ExchangeError):
        return RedirectResponse(target + "failed", 303)


def redeem(request: Request, conn: Connection, stage: str, ticket: str):
    tenants.check_origin(request)
    ctx = membership.resolve_scope(request, conn)
    person = current(request, conn)
    browser = request.cookies.get(BROWSER, "")
    if not browser:
        raise HTTPException(400, EXPIRED)
    row = take(ctx, stage, ticket, browser=session_hash(browser))
    if row["owner_digest"] != (person.digest if person else None):
        raise HTTPException(409, "로그인한 계정이 변경되었습니다. 다시 시도해 주세요.")
    return ctx, row, person


def clear(response: Response):
    response.delete_cookie(BROWSER, secure=True, httponly=True, samesite="lax", path="/")


def lock_identities(ctx: Scope, provider: Provider, *, removing=False):
    # Serialize unlink against in-flight session creation without granting UPDATE
    # on immutable identities. Logins share the lock, only unlink is exclusive.
    ctx.conn.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended(%s,193))"
        if removing
        else "SELECT pg_advisory_xact_lock_shared(hashtextextended(%s,193))",
        (f"{ctx.org}/{provider}",),
    )


@router.post("/complete")
def complete(
    data: Ticket,
    request: Request,
    response: Response,
    conn: Connection = Depends(connection, scope="function"),
):
    ctx, flow, owner = redeem(request, conn, "handoff", data.ticket)
    provider = flow["provider"]
    lock_identities(ctx, provider)
    row = conn.execute(
        """SELECT account_id FROM member_identities
            WHERE org_id=%s AND provider=%s AND subject=%s""",
        (ctx.org, provider, flow["subject"]),
    ).fetchone()
    if row:
        if owner:
            raise HTTPException(409, CONFLICT)
        person = members.issue_session(
            ctx,
            request,
            response,
            row["account_id"],
            auto_login=members.keeps_login(request, BROWSER),
            provider=provider,
            revision=flow["client_revision"],
        )
        clear(response)
        return {"state": "active", "member": person.summary()}
    ticket = secrets.token_urlsafe(32)
    save(ctx, "connect", ticket, flow, 900)
    return {
        "state": "connect",
        "provider": provider,
        "ticket": ticket,
        "signed_in": bool(owner),
        "auto_login": members.keeps_login(request, BROWSER),
    }


def attach(ctx: Scope, flow: dict, site: UUID, account: UUID):
    row = ctx.conn.execute(
        """INSERT INTO member_identities(org_id,site_id,account_id,provider,subject)
            VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING provider""",
        (ctx.org, site, account, flow["provider"], flow["subject"]),
    ).fetchone()
    if not row:
        raise HTTPException(409, CONFLICT)
    ctx.audit("member.link.v1." + flow["provider"], account, site)


@router.post("/register", status_code=201)
def register(
    data: Register,
    request: Request,
    response: Response,
    conn: Connection = Depends(connection, scope="function"),
):
    ctx, flow, owner = redeem(request, conn, "connect", data.ticket)
    if owner:
        raise HTTPException(409, CONFLICT)
    account = uuid4()
    result = membership.register(ctx, data.signup, "web", account=account)
    attach(ctx, flow, data.signup.site_id, account)
    clear(response)
    return result


def own_login(person: members.Member):
    return person.conn.execute(
        "SELECT login FROM web_members WHERE org_id=%s AND site_id=%s AND id=%s",
        (person.org, person.site, person.account),
    ).fetchone()["login"]


@router.post("/connect")
def connect(data: Connect, request: Request, response: Response):
    with request.app.state.pool.connection() as conn:
        ctx, flow, owner = redeem(request, conn, "connect", data.ticket)
        login = own_login(owner) if owner else data.login
        if not login:
            raise HTTPException(422, "아이디를 입력해 주세요.")
        account = members.authenticate(
            ctx, members.Credentials(login=login, password=data.password)
        )
        if account:
            if owner and account["id"] != owner.account:
                raise HTTPException(409, CONFLICT)
            keep = members.keeps_login(request, BROWSER)
            if not owner and data.auto_login is not None:
                keep = data.auto_login
            person = members.issue_session(
                ctx,
                request,
                response,
                account["id"],
                verified=account["password_hash"],
                auto_login=keep,
            )
            attach(person, flow, person.site, person.account)
            clear(response)
            return person.summary()
        # Keep both the login throttle and the original short retry window.
        remaining = flow["expires_at"] - epoch()
        if remaining > 0:
            save(ctx, "connect", data.ticket, flow, remaining)
    raise HTTPException(400, "아이디 또는 비밀번호를 확인해 주세요.")


@router.post("/{provider}/remove")
def remove(provider: Provider, data: Confirm, request: Request, response: Response):
    with request.app.state.pool.connection() as conn:
        person = members.member(request, conn)
        account = members.authenticate(
            person, members.Credentials(login=own_login(person), password=data.password)
        )
        if account and person.account == account["id"]:
            lock_identities(person, provider, removing=True)
            row = conn.execute(
                """DELETE FROM member_identities WHERE org_id=%s AND site_id=%s
                AND account_id=%s AND provider=%s RETURNING provider""",
                (person.org, person.site, person.account, provider),
            ).fetchone()
            if not row:
                raise HTTPException(404, "연결된 계정이 없습니다.")
            conn.execute(
                """DELETE FROM member_sessions WHERE org_id=%s AND site_id=%s
                AND account_id=%s AND oauth_provider=%s""",
                (person.org, person.site, person.account, provider),
            )
            person.audit("member.unlink." + provider, person.account)
            return members.issue_session(
                person,
                request,
                response,
                person.account,
                verified=account["password_hash"],
                auto_login=members.keeps_login(request),
            ).summary()
    raise HTTPException(400, "비밀번호를 확인해 주세요.")
