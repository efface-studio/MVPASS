"""MVPASS staff only. No customer credentials grant access to these routes."""

import hmac
import secrets
from collections.abc import Generator
from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from psycopg import Connection
from psycopg.types.json import Jsonb
from pydantic import Field, field_validator, model_validator

from . import sheets
from .auth import client_name, dummy, passwords, session_hash
from .db import bind, needed
from .db import connection as tenant_connection
from .features import ALL, FEATURES, PLANS, Plan, extras, lock_org, selected
from .schema import MIN_PASSWORD_LENGTH, Code, Data, Label, valid_password
from .service_policy import YOUTH_PRESET, Operations
from .tenants import address

router = APIRouter(prefix="/v1/platform", tags=["MVPASS 운영"])
COOKIE = "mvpass_platform"
LIFETIME = 7200
COLUMNS = "id,slug,name,plan,features,enabled,revision,created_at,updated_at,admin_hours,member_hours,qr_seconds,advance_days,operations"


class Login(Data):
    login: Code
    password: str = Field(min_length=1, max_length=256, repr=False)
    auto_login: bool = Field(default=True, strict=True)


class Selection(Data):
    name: Label
    operations: Operations | None = None
    plan: Plan
    features: list[Code] = Field(min_length=1, max_length=len(ALL))
    confirmed_extras: list[Code] = Field(default_factory=list, max_length=len(ALL))

    @model_validator(mode="after")
    def validate_features(self):
        self.features = selected(self.plan, self.features, self.confirmed_extras)
        if (
            "facility_visit" in self.features
            and self.operations
            and not (
                self.operations.birth_lookup
                or self.operations.number_lookup
                or set(self.features).intersection({"qr", "kiosk_login"})
            )
        ):
            raise ValueError("현장 회원 확인 수단을 하나 이상 선택하세요.")
        return self


class NewCustomer(Selection):
    slug: str = Field(min_length=1, max_length=63)
    owner: Code
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=256, repr=False)
    site: Label

    @field_validator("slug")
    @classmethod
    def validate_slug(cls, value: str):
        return address(value)

    @model_validator(mode="after")
    def validate_password(self):
        if not valid_password(self.owner, self.password):
            raise ValueError("비밀번호를 확인해 주세요.")
        return self


class ChangeCustomer(Selection):
    revision: int = Field(strict=True, gt=0, le=2**53 - 1)
    enabled: bool = Field(strict=True)


def check_origin(request: Request):
    cfg = request.app.state.settings
    if request.headers.get("origin") != (cfg.platform_origin or cfg.origin):
        raise HTTPException(403, "운영자 요청 출처를 확인할 수 없습니다.")


def pool(request: Request):
    origin = request.app.state.settings.platform_origin
    if origin and request.headers.get("host", "").lower() != urlsplit(origin).netloc.lower():
        raise HTTPException(404, "운영자 서비스 주소를 확인하세요.")
    if request.app.state.control is None:
        raise HTTPException(503, "MVPASS 운영자 서비스가 구성되지 않았습니다.")
    return request.app.state.control


def connection(request: Request) -> Generator[Connection]:
    with pool(request).connection() as conn:
        yield conn


@dataclass
class Operator:
    conn: Connection
    id: UUID
    login: str
    csrf: str
    expires_at: int

    def public(self):
        return {
            "login": self.login,
            "csrf": self.csrf,
            "expires_at": self.expires_at,
            "plans": PLANS,
            "options": FEATURES,
            "operation_defaults": Operations(),
            "operation_presets": {"youth": YOUTH_PRESET},
        }

    def audit(self, action: str, row: dict | None = None, *, subject: str | None = None):
        # Only store the contract. Credentials and customer data never enter this log.
        state = (
            {k: row[k] for k in ("name", "plan", "features", "enabled", "revision")}
            if row
            else None
        )
        if state:
            state["extras"] = extras(state["plan"], state["features"])
            for key in ("slug", "admin_hours", "member_hours", "qr_seconds", "advance_days"):
                state[key] = row[key]
            if row.get("operations"):
                state["operations"] = row["operations"]
            if subject:
                state["subject"] = subject
        self.conn.execute(
            """INSERT INTO control.changes(operator_id,action,org_id,snapshot)
            VALUES(%s,%s,%s,%s)""",
            (self.id, action, row["id"] if row else None, Jsonb(state) if state else None),
        )


def operator(
    request: Request, conn: Connection = Depends(connection, scope="function")
) -> Operator:
    raw = request.cookies.get(COOKIE, "")
    row = conn.execute(
        """SELECT o.id,o.login,s.expires_at FROM control.sessions s JOIN control.operators o ON o.id=s.operator_id
        WHERE s.digest=%s AND s.expires_at>now() AND o.enabled AND NOT o.awaiting_activation""",
        (session_hash(raw),),
    ).fetchone()
    if not row:
        raise HTTPException(401, "운영자 계정으로 로그인해 주세요.")
    csrf = request.app.state.settings.mac("platform-csrf", raw.encode()).hex()
    if request.method != "GET":
        check_origin(request)
        if not hmac.compare_digest(csrf.encode(), request.headers.get("x-csrf", "").encode()):
            raise HTTPException(403, "운영자 세션을 확인해 주세요.")
    if request.method == "GET":
        conn.execute(
            """UPDATE control.sessions SET last_seen_at=now() WHERE digest=%s
            AND (last_seen_at IS NULL OR last_seen_at < now()-interval '1 minute')""",
            (session_hash(raw),),
        )
    return Operator(conn, row["id"], row["login"], csrf, int(row["expires_at"].timestamp()))


@router.post("/login")
def login(data: Login, request: Request, response: Response):
    check_origin(request)
    cfg = request.app.state.settings
    with pool(request).connection() as conn:
        row = conn.execute(
            "SELECT id,login,password_hash FROM control.operators WHERE login=%s AND enabled AND NOT awaiting_activation FOR SHARE",
            (data.login,),
        ).fetchone()
        bucket = cfg.mac("platform-login", row["id"].bytes if row else b"unknown")
        conn.execute("DELETE FROM control.attempts WHERE reset_at<=now()")
        attempts = conn.execute(
            """INSERT INTO control.attempts(bucket,attempts,reset_at)
            VALUES(%s,1,now()+interval '10 minutes') ON CONFLICT(bucket) DO UPDATE SET
            attempts=control.attempts.attempts+1 RETURNING attempts""",
            (bucket,),
        ).fetchone()
        if attempts["attempts"] > 8:
            raise HTTPException(429, "로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.")
        try:
            ok = passwords.verify(row["password_hash"] if row else dummy, data.password)
        except VerificationError:
            ok = False
        if ok and row:
            raw = secrets.token_urlsafe(40)
            conn.execute("DELETE FROM control.attempts WHERE bucket=%s", (bucket,))
            previous = session_hash(request.cookies.get(COOKIE, ""))
            conn.execute(
                "DELETE FROM control.sessions WHERE expires_at<=now() OR digest=%s", (previous,)
            )
            issued = conn.execute(
                """INSERT INTO control.sessions(digest,operator_id,expires_at,client,started)
                 VALUES(%s,%s,now()+%s*interval '1 second',%s,now()) RETURNING expires_at""",
                (session_hash(raw), row["id"], LIFETIME, client_name(request)),
            ).fetchone()
            ctx = Operator(
                conn,
                row["id"],
                row["login"],
                cfg.mac("platform-csrf", raw.encode()).hex(),
                int(issued["expires_at"].timestamp()),
            )
            ctx.audit("login")
            response.set_cookie(
                COOKIE,
                raw,
                max_age=LIFETIME if data.auto_login else None,
                path="/v1/platform",
                httponly=True,
                secure=bool(cfg.platform_origin) or cfg.origin.startswith("https://"),
                samesite="strict",
            )
            return ctx.public()
    # Commit the failed attempt counter first.
    raise HTTPException(401, "운영자 아이디와 비밀번호를 확인해 주세요.")


@router.get("/me")
def me(ctx: Operator = Depends(operator)):
    return ctx.public()


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, ctx: Operator = Depends(operator)):
    ctx.conn.execute(
        "DELETE FROM control.sessions WHERE digest=%s", (session_hash(request.cookies[COOKIE]),)
    )
    ctx.audit("logout")
    response.delete_cookie(
        COOKIE,
        path="/v1/platform",
        httponly=True,
        samesite="strict",
        secure=bool(request.app.state.settings.platform_origin)
        or request.app.state.settings.origin.startswith("https://"),
    )


@router.get("/account-scopes")
def account_scopes(
    view: Literal["people", "staff"],
    current: UUID | None = None,
    ctx: Operator = Depends(operator),
    conn: Connection = Depends(tenant_connection, scope="function"),
):
    # Only counts belong in the quick switcher. Never grant the control role
    # access to member records or open a workspace for a background count.
    rows = ctx.conn.execute(
        """SELECT id,name,slug FROM fp.organizations
        WHERE enabled AND (%(staff)s OR 'people'=ANY(features))
        ORDER BY (id=%(current)s::uuid) DESC,lower(name),id LIMIT 26""",
        {"current": current, "staff": view == "staff"},
    ).fetchall()
    items = rows[:25]
    for row in items:
        org = row["id"]
        if view == "people":
            bind(conn, org)
            count = conn.execute(
                """SELECT count(*) AS n FROM users u JOIN organizations o ON o.id=u.org_id
                WHERE u.org_id=%s AND o.enabled AND 'people'=ANY(o.features)""",
                (org,),
            )
        else:
            bind(ctx.conn, org)
            count = ctx.conn.execute(
                """SELECT count(*) AS n FROM fp.admins a
                LEFT JOIN fp.workplaces w ON (w.org_id,w.id)=(a.org_id,a.site_id)
                WHERE a.org_id=%s AND w.deleted_at IS NULL""",
                (org,),
            )
        row["count"] = count.fetchone()["n"]
    return {"items": items, "more": len(rows) > len(items)}


@router.get("/organizations")
def customers(
    q: str = Query("", max_length=80),
    enabled: bool | None = None,
    plan: Plan | None = None,
    feature: Code | None = None,
    recent: bool = False,
    sort: Literal["name", "plan", "features", "enabled", "created_at", "updated_at"] = "updated_at",
    descending: bool = True,
    picked: list[UUID] | None = Query(None, max_length=25),
    offset: int = Query(0, ge=0, le=10000000),
    ctx: Operator = Depends(operator),
    excel: bool = False,
):
    if picked and not excel:
        raise HTTPException(422, "선택 항목은 Excel 저장 시에만 지정할 수 있습니다.")
    # Apply sorting before pagination. Only fixed SQL expressions can reach ORDER BY.
    column = {
        "name": "lower(name)",
        "plan": "CASE plan WHEN 'basic' THEN 0 WHEN 'standard' THEN 1 ELSE 2 END",
        "features": "cardinality(features)",
        "enabled": "enabled",
        "created_at": "created_at",
        "updated_at": "updated_at",
    }[sort]
    order = column + (" DESC" if descending else " ASC")
    term = q.strip().lower()
    try:
        slug = address(term)
    except ValueError:
        slug = term
    args = {
        "q": term,
        "code": slug,
        "enabled": enabled,
        "limit": sheets.FETCH_ROWS if excel else 25,
        "offset": 0 if excel else offset,
        "plan": plan,
        "feature": feature,
        "recent": recent,
        "picked": picked,
    }
    criteria = """WHERE (%(plan)s::text IS NULL OR plan=%(plan)s)
        AND (%(feature)s::text IS NULL OR %(feature)s=ANY(features))
        AND (NOT %(recent)s OR created_at >= now() - interval '30 days')
        AND (%(picked)s::uuid[] IS NULL OR id=ANY(%(picked)s))
        AND (strpos(lower(name),%(q)s)>0 OR strpos(lower(slug),%(code)s)>0)"""
    where = criteria + " AND (%(enabled)s::boolean IS NULL OR enabled=%(enabled)s)"
    rows = ctx.conn.execute(
        "SELECT "
        + COLUMNS
        + " FROM fp.organizations "
        + where
        + " ORDER BY "
        + order
        + ",id LIMIT %(limit)s OFFSET %(offset)s",
        args,
    ).fetchall()
    if excel:
        if picked and len(rows) != len(picked):
            raise HTTPException(409, "선택한 기관이 변경되었습니다. 목록을 다시 확인해 주세요.")
        return sheets.operator_file(ctx, "organizations", rows)
    totals = ctx.conn.execute(
        "SELECT count(*) AS total FROM fp.organizations " + where, args
    ).fetchone()
    counts = ctx.conn.execute(
        "SELECT count(*) AS all_count,count(*) FILTER(WHERE enabled) AS active FROM fp.organizations "
        + criteria,
        args,
    ).fetchone()
    return {"items": rows, **totals, **counts}


@router.post("/organizations", status_code=201)
def create(data: NewCustomer, ctx: Operator = Depends(operator)):
    if ctx.conn.execute("SELECT 1 FROM control.addresses WHERE slug=%s", (data.slug,)).fetchone():
        raise HTTPException(
            409, "이미 사용 중이거나 이전에 사용된 주소입니다. 다른 주소를 입력하세요."
        )
    row = ctx.conn.execute(
        """SELECT control.provision(%s,%s,%s,%s,%s,%s,%s) AS id""",
        (
            data.slug,
            data.name,
            data.plan,
            data.features,
            data.site,
            data.owner,
            passwords.hash(data.password),
        ),
    ).fetchone()
    if data.operations is not None:
        ctx.conn.execute(
            "UPDATE fp.organizations SET operations=%s WHERE id=%s",
            (Jsonb(data.operations.model_dump(mode="json")), row["id"]),
        )
    org = ctx.conn.execute(
        "SELECT " + COLUMNS + " FROM fp.organizations WHERE id=%s", (row["id"],)
    ).fetchone()
    ctx.audit("created", org)
    return org


@router.get("/organizations/{org_id}")
def customer(org_id: UUID, ctx: Operator = Depends(operator)):
    org = needed(
        ctx.conn.execute(
            "SELECT " + COLUMNS + " FROM fp.organizations WHERE id=%s", (org_id,)
        ).fetchone()
    )
    history = ctx.conn.execute(
        """SELECT o.login,c.action,c.snapshot,c.created_at FROM control.changes c
        JOIN control.operators o ON c.operator_id=o.id WHERE c.org_id=%s ORDER BY c.id DESC LIMIT 50""",
        (org_id,),
    ).fetchall()
    return {"organization": org, "history": history}


def lock_customer(ctx: Operator, org_id: UUID, revision: int):
    lock_org(ctx.conn, org_id, exclusive=True)
    old = needed(
        ctx.conn.execute(
            "SELECT " + COLUMNS + " FROM fp.organizations WHERE id=%s FOR UPDATE", (org_id,)
        ).fetchone()
    )
    if old["revision"] != revision:
        raise HTTPException(
            409, "다른 운영자가 설정을 변경했습니다. 최신 설정을 다시 불러와 주세요."
        )
    return old


@router.put("/organizations/{org_id}")
def update(org_id: UUID, data: ChangeCustomer, ctx: Operator = Depends(operator)):
    old = lock_customer(ctx, org_id, data.revision)
    settings = (
        data.operations.model_dump(mode="json")
        if data.operations is not None
        else old["operations"]
    )
    ops = Operations.model_validate(settings)
    if "facility_visit" in data.features and not (
        ops.birth_lookup
        or ops.number_lookup
        or set(data.features).intersection({"qr", "kiosk_login"})
    ):
        raise HTTPException(422, "현장 회원 확인 수단을 하나 이상 선택하세요.")
    if "facility_visit" not in data.features and "facility_visit" in old["features"]:
        bind(ctx.conn, org_id)
        if not ctx.conn.execute("SELECT control.can_change_center() AS ready").fetchone()["ready"]:
            raise HTTPException(
                409,
                "예약 확정 또는 이용 중인 회원 공간이 있습니다. 해당 이용 종료나 취소 후 방문 확인을 해제하세요.",
            )
    if "multi" not in data.features and "multi" in old["features"]:
        bind(ctx.conn, org_id)
        n = ctx.conn.execute(
            "SELECT count(*) AS n FROM fp.workplaces WHERE org_id=%s AND deleted_at IS NULL",
            (org_id,),
        ).fetchone()
        if n["n"] > 1:
            raise HTTPException(
                409, "사업장이 두 곳 이상입니다. 여러 사업장 관리 기능을 유지해 주세요."
            )
    if settings == old["operations"] and all(
        old[k] == getattr(data, k) for k in ("name", "enabled", "features", "plan")
    ):
        return old
    suspend = old["enabled"] and not data.enabled
    row = ctx.conn.execute(
        """UPDATE fp.organizations SET name=%s,plan=%s,features=%s,enabled=%s,operations=%s,
        login_epoch=login_epoch+%s,revision=revision+1,updated_at=now() WHERE id=%s RETURNING """
        + COLUMNS,
        (data.name, data.plan, data.features, data.enabled, Jsonb(settings), int(suspend), org_id),
    ).fetchone()
    action = (
        "paused" if suspend else "resumed" if not old["enabled"] and data.enabled else "updated"
    )
    ctx.audit(action, row)
    return row
