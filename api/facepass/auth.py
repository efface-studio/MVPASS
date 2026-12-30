import hashlib
import hmac
import secrets
from dataclasses import dataclass
from uuid import UUID

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from psycopg import Connection

from .db import Scope, bind, connection
from .features import contract_for
from .schema import Login
from .tenants import check_origin, resolve, tenant

router = APIRouter(prefix="/v1/admin", tags=["관리자 세션"])
passwords = PasswordHasher()
dummy = passwords.hash(secrets.token_urlsafe(40))
COOKIE = "fp_session"


def client_name(request: Request) -> str:
    # Do not log or persist raw browser identifiers or network addresses.
    ua = request.headers.get("user-agent", "").lower()
    os_name = next(
        (
            name
            for key, name in (
                ("android", "Android"),
                ("ipad", "iPad"),
                ("iphone", "iPhone"),
                ("windows", "Windows"),
                ("macintosh", "Mac"),
                ("linux", "Linux"),
            )
            if key in ua
        ),
        "기기",
    )
    browser = next(
        (
            name
            for key, name in (
                ("edg", "Edge"),
                ("samsungbrowser", "삼성 인터넷"),
                ("firefox", "Firefox"),
                ("fxios", "Firefox"),
                ("crios", "Chrome"),
                ("chrome", "Chrome"),
                ("safari", "Safari"),
            )
            if key in ua
        ),
        "브라우저",
    )
    return f"{os_name} · {browser}"


def session_hash(value: str) -> bytes:
    return hashlib.sha256(value.encode()).digest()


@dataclass
class Admin(Scope):
    role: str
    login: str
    organization: str
    slug: str
    token: str
    expires_at: int
    platform: bool = False

    @property
    def kiosk_code(self) -> str:
        return self.conn.execute(
            "SELECT kiosk_code FROM fp.organizations WHERE id=%s", (self.org,)
        ).fetchone()["kiosk_code"]

    def csrf(self) -> str:
        return self.cfg.mac("csrf", self.token.encode()).hex()

    def public(self):
        return {
            **self.contract.public(),
            "login": self.login,
            "organization": self.organization,
            "slug": self.slug,
            "kiosk_code": self.kiosk_code,
            "org_id": self.org,
            "expires_at": self.expires_at,
            "role": self.role,
            "site_id": self.site,
            "csrf": self.csrf(),
            **({"platform": True} if self.platform else {}),
        }

    def owner(self):
        if self.role != "owner":
            raise HTTPException(403, "조직 관리자 권한이 필요합니다")

    def allow_site(self, site: UUID | None) -> UUID | None:
        if self.site and site and self.site != site:
            raise HTTPException(403, "사업장 권한이 없습니다")
        return self.site or site


def admin(request: Request, conn: Connection = Depends(connection, scope="function")) -> Admin:
    error = HTTPException(401, "다시 로그인해 주세요")
    if "workspace_org" in request.path_params:
        ctx = getattr(request.state, "workspace_admin", None)
        if (
            not isinstance(ctx, Admin)
            or not ctx.platform
            or ctx.conn is not conn
            or str(ctx.org) != request.path_params["workspace_org"]
        ):
            raise error
        return ctx
    code = tenant(request)
    raw = request.cookies.get(COOKIE, "")
    try:
        org = UUID(raw.split(".", 1)[0])
    except ValueError as e:
        raise error from e
    if code and resolve(conn, code) != org:
        raise error
    bind(conn, org)
    policy = contract_for(conn, org)
    row = conn.execute(
        """SELECT a.id,a.role,a.login,a.site_id,o.name,o.slug,s.expires_at
        FROM sessions s JOIN admins a ON a.org_id=s.org_id AND a.id=s.admin_id
        JOIN organizations o ON o.id=s.org_id
        WHERE s.org_id=%s AND s.digest=%s AND s.expires_at>now() AND a.enabled AND o.enabled AND s.login_epoch=o.login_epoch
        AND (a.site_id IS NULL OR EXISTS (SELECT 1 FROM workplaces w
            WHERE w.org_id=a.org_id AND w.id=a.site_id AND w.deleted_at IS NULL))""",
        (org, session_hash(raw)),
    ).fetchone()
    if not row:
        raise error
    bind(conn, org, row["site_id"])
    ctx = Admin(
        conn,
        request.app.state.settings,
        org,
        row["id"],
        row["site_id"],
        row["role"],
        row["login"],
        row["name"],
        row["slug"],
        raw,
        int(row["expires_at"].timestamp()),
        contract=policy,
    )
    if request.method not in {"HEAD", "GET"}:
        check_origin(request)
        if not hmac.compare_digest(request.headers.get("x-csrf", "").encode(), ctx.csrf().encode()):
            raise HTTPException(403, "세션을 갱신해 주세요")
        if ctx.role == "auditor" and request.scope["route"].path not in {
            "/v1/admin/logout",
            "/v1/admin/account/password",
            "/v1/admin/account/sessions/{handle}",
        }:
            raise HTTPException(403, "조회 전용 계정입니다")
    if request.method == "GET":
        conn.execute(
            """UPDATE sessions SET last_seen_at=now()
            WHERE org_id=%s AND digest=%s
            AND (last_seen_at IS NULL OR last_seen_at < now()-interval '1 minute')""",
            (org, session_hash(raw)),
        )
    return ctx


def throttle_login(conn: Connection, org: UUID, bucket: bytes):
    conn.execute("DELETE FROM login_limits WHERE org_id=%s AND reset_at<=now()", (org,))
    attempts = conn.execute(
        """INSERT INTO login_limits(org_id,bucket,attempts,reset_at)
        VALUES (%s,%s,1,now()+interval '10 minutes')
        ON CONFLICT(org_id,bucket) DO UPDATE SET
        attempts=CASE WHEN login_limits.reset_at<=now() THEN 1 ELSE login_limits.attempts+1 END,
        reset_at=CASE WHEN login_limits.reset_at<=now() THEN EXCLUDED.reset_at ELSE login_limits.reset_at END
        RETURNING attempts""",
        (org, bucket),
    ).fetchone()["attempts"]
    if attempts > 8:
        raise HTTPException(429, "로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요")


@router.post("/login")
def login(data: Login, request: Request, response: Response):
    check_origin(request)
    cfg = request.app.state.settings
    code = tenant(request)
    if code and code != data.organization:
        raise HTTPException(401, "기관 주소와 로그인 정보를 확인해 주세요.")
    verified = False
    user = None
    with request.app.state.pool.connection() as conn:
        org = resolve(conn, data.organization)
        if org:
            bind(conn, org)
            policy = contract_for(conn, org)
            if code and resolve(conn, code) != org:
                raise HTTPException(401, "기관 주소와 로그인 정보를 확인해 주세요.")
            bucket = cfg.mac("login", f"{org}/{data.login}".encode())
            throttle_login(conn, org, bucket)
            user = conn.execute(
                """SELECT a.*,o.name,o.slug,o.login_epoch FROM admins a JOIN organizations o ON a.org_id=o.id
                              WHERE a.org_id=%s AND a.login=%s AND a.enabled AND o.enabled
        AND (a.site_id IS NULL OR EXISTS (SELECT 1 FROM workplaces w
            WHERE w.org_id=a.org_id AND w.id=a.site_id AND w.deleted_at IS NULL))""",
                (org, data.login),
            ).fetchone()
        try:
            verified = passwords.verify(user["password_hash"] if user else dummy, data.password)
        except VerificationError:
            verified = False
        if (
            verified
            and user
            and conn.execute(
                "SELECT fp.confirm_admin_login(%s,%s) AS valid", (user["id"], user["password_hash"])
            ).fetchone()["valid"]
        ):
            conn.execute("DELETE FROM login_limits WHERE org_id=%s AND bucket=%s", (org, bucket))
            raw = f"{org}.{secrets.token_urlsafe(32)}"
            previous = session_hash(request.cookies.get(COOKIE, ""))
            conn.execute(
                "DELETE FROM sessions WHERE org_id=%s AND (expires_at<=now() OR digest=%s)",
                (org, previous),
            )
            issued = conn.execute(
                """INSERT INTO sessions(org_id,digest,admin_id,expires_at,login_epoch,client,started)
                            VALUES (%s,%s,%s,now()+%s*interval '1 hour',%s,%s,now()) RETURNING expires_at""",
                (
                    org,
                    session_hash(raw),
                    user["id"],
                    policy.admin_hours,
                    user["login_epoch"],
                    client_name(request),
                ),
            ).fetchone()
            ctx = Admin(
                conn,
                cfg,
                org,
                user["id"],
                user["site_id"],
                user["role"],
                user["login"],
                user["name"],
                user["slug"],
                raw,
                int(issued["expires_at"].timestamp()),
                contract=policy,
            )
            ctx.audit("login", user["id"])
            response.set_cookie(
                COOKIE,
                raw,
                httponly=True,
                secure=cfg.origin.startswith("https://"),
                samesite="strict",
                path="/v1/admin",
                max_age=policy.admin_hours * 3600 if data.auto_login else None,
            )
            return ctx.public()
    raise HTTPException(401, "조직 코드와 로그인 정보를 확인해 주세요")


@router.get("/me")
def me(ctx: Admin = Depends(admin)):
    return ctx.public()


@router.post("/logout", status_code=204)
def logout(response: Response, ctx: Admin = Depends(admin)):
    ctx.conn.execute(
        "DELETE FROM sessions WHERE org_id=%s AND digest=%s", (ctx.org, session_hash(ctx.token))
    )
    ctx.audit("logout", ctx.actor)
    response.delete_cookie(
        COOKIE,
        path="/v1/admin",
        httponly=True,
        samesite="strict",
        secure=ctx.cfg.origin.startswith("https://"),
    )
