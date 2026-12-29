"""Service-wide operational settings. No tenant content or impersonation."""

from copy import copy
from typing import Literal
from uuid import UUID

from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from psycopg import Connection
from pydantic import Field, field_validator

from . import branding, sheets
from .audit_labels import ACTIONS
from .auth import passwords, session_hash
from .db import bind, needed
from .db import connection as tenant_connection
from .directory import Directory, DirectoryReader, directory_rows
from .features import FEATURES, contract_for
from .history import History
from .platform_console import COLUMNS, COOKIE, Operator, lock_customer, operator
from .schema import MIN_PASSWORD_LENGTH, Code, Data, valid_password
from .tenant_address import display_slug
from .tenants import address

router = APIRouter(prefix="/v1/platform", tags=["서비스 운영"])


class Revision(Data):
    revision: int = Field(gt=0, le=2**53 - 1, strict=True)


class SettingsChange(Revision):
    admin_hours: int = Field(ge=1, le=24, strict=True)
    member_hours: int = Field(ge=1, le=720, strict=True)
    qr_seconds: int = Field(ge=30, le=120, strict=True)
    advance_days: int = Field(ge=1, le=365, strict=True)


class OperatorBrand(branding.BrandChange):
    org_revision: int = Field(gt=0, le=2**53 - 1, strict=True)


@router.get("/organizations/{org_id}/branding")
def read_brand(org_id: UUID, ctx: Operator = Depends(operator)):
    bind(ctx.conn, org_id)
    needed(ctx.conn.execute("SELECT id FROM fp.organizations WHERE id=%s", (org_id,)).fetchone())
    return branding.current(ctx.conn, org_id)


@router.put("/organizations/{org_id}/branding")
def edit_brand(org_id: UUID, data: OperatorBrand, ctx: Operator = Depends(operator)):
    lock_customer(ctx, org_id, data.org_revision)
    bind(ctx.conn, org_id)
    result = branding.update(ctx.conn, org_id, data)
    color = result["accent"] or "기본색"
    logo = "로고 변경" if data.logo else "로고 삭제"
    amended(
        ctx, org_id, "branding", f"{logo} · {color}" if "logo" in data.model_fields_set else color
    )
    return result


class Rename(Revision):
    slug: str = Field(min_length=1, max_length=63)
    previous: Code

    @field_validator("slug")
    @classmethod
    def normalize(cls, value: str):
        return address(value)


class AdminChange(Revision):
    action: Literal["disable", "enable", "logout"]


class PasswordChange(Data):
    current: str = Field(min_length=1, max_length=256, repr=False)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=256, repr=False)


def feature_counts(ctx: Operator):
    return ctx.conn.execute(
        """SELECT key,count(*) AS total, count(*) FILTER(WHERE enabled) AS active
           FROM fp.organizations CROSS JOIN LATERAL unnest(features) AS f(key) GROUP BY key"""
    ).fetchall()


@router.get("/feature-usage.xlsx")
def feature_usage(
    q: str = Query("", max_length=120),
    category: str = Query("", max_length=60),
    ctx: Operator = Depends(operator),
):
    counts = {row["key"]: row for row in feature_counts(ctx)}
    term = q.strip().lower()
    rows = []
    for option in FEATURES:
        if (
            category
            and option.group != category
            or term not in (option.name + option.group).lower()
        ):
            continue
        c = counts.get(option.key, {})
        rows.append(
            dict(
                name=option.name,
                group=option.group,
                minimum=option.minimum,
                total=c.get("total", 0),
                active=c.get("active", 0),
            )
        )
    return sheets.operator_file(ctx, "features", rows)


@router.get("/overview")
def overview(ctx: Operator = Depends(operator)):
    summary = ctx.conn.execute(
        """SELECT count(*) AS total,count(*) FILTER (WHERE enabled) AS active,
        count(*) FILTER(WHERE created_at>=now()-interval '30 days') AS recent FROM fp.organizations"""
    ).fetchone()
    plans = ctx.conn.execute(
        """SELECT plan,count(*) AS total, count(*) FILTER (WHERE enabled) AS active
            FROM fp.organizations GROUP BY plan"""
    ).fetchall()
    counts = feature_counts(ctx)
    latest = ctx.conn.execute(
        "SELECT " + COLUMNS + " FROM fp.organizations ORDER BY updated_at DESC,id LIMIT 6"
    ).fetchall()
    inbox = ctx.conn.execute(
        """SELECT count(*) FILTER (WHERE status='new') AS new,
                  count(*) FILTER (WHERE status='active') AS active,
                  count(*) FILTER (WHERE status='new' AND created_at<=now()-interval '24 hours')
                    AS waiting_day,
                  count(*) FILTER (WHERE created_at >=
                    (date_trunc('day', now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul'))
                    AS today
           FROM control.inquiries WHERE expires_at>now()"""
    ).fetchone()
    return {**summary, "plans": plans, "features": counts, "latest": latest, "inbox": inbox}


@router.get("/changes")
def changes(
    org_id: UUID | None = None,
    category: Literal["customer", "account", "session", "workspace"] | None = None,
    offset: int = Query(0, ge=0, le=10000000),
    ctx: Operator = Depends(operator),
    excel: bool = False,
    filters: History = Depends(),
):
    clauses = {
        "customer": " AND c.org_id IS NOT NULL AND c.action NOT LIKE 'admin.%' AND c.action NOT LIKE 'workspace.%'",
        "workspace": " AND c.action LIKE 'workspace.%'",
        "account": " AND (c.action LIKE 'admin.%' OR c.action LIKE 'operator.%')",
        "session": " AND c.action IN ('login','logout')",
        None: "",
    }
    condition = " WHERE (%(org)s::uuid IS NULL OR c.org_id=%(org)s)" + clauses[category].replace(
        "%", "%%"
    )
    condition += """
        AND (%(start)s::timestamptz IS NULL OR c.created_at>=%(start)s)
        AND (%(end)s::timestamptz IS NULL OR c.created_at<%(end)s)
        AND (%(q)s='' OR (
        (%(by)s='any' AND (c.action=ANY(%(ops)s::text[]) OR
            c.snapshot->>'workspace'=ANY(%(labels)s::text[]) OR
            strpos(lower(concat_ws(chr(31),c.action,c.snapshot->>'workspace')),%(q)s)>0))
        OR (%(by)s IN ('any','actor') AND strpos(lower(o.login),%(q)s)>0)
        OR (%(by)s IN ('any','target') AND strpos(lower(concat_ws(chr(31),g.name,g.slug,c.org_id,
           c.snapshot->>'target_id',c.snapshot->>'staff_login',c.snapshot->>'device_id',c.snapshot->>'site_id',
           c.snapshot->>'site',c.snapshot->>'device')),%(q)s)>0)
        OR (%(by)s IN ('any','record') AND strpos(concat_ws(chr(31),c.id,c.snapshot->>'audit_id'),%(q)s)>0)
        ))"""
    source = """ FROM control.changes c JOIN control.operators o ON c.operator_id=o.id
        LEFT JOIN fp.organizations g ON c.org_id=g.id"""
    params = {
        **filters.params,
        "ops": filters.matching(sheets.OPERATOR_ACTIONS),
        "org": org_id,
        "limit": sheets.FETCH_ROWS if excel else 25,
        "offset": 0 if excel else offset,
    }
    total = ctx.conn.execute("SELECT count(*) AS n" + source + condition, params).fetchone()["n"]
    rows = ctx.conn.execute(
        """SELECT c.id,c.created_at,c.org_id,c.action,o.login,c.snapshot,g.name,g.slug"""
        + source
        + condition
        + " ORDER BY c.id DESC LIMIT %(limit)s OFFSET %(offset)s",
        params,
    ).fetchall()
    for row in rows:
        workspace = (row["snapshot"] or {}).get("workspace")
        if workspace:
            row["workspace_title"] = ACTIONS.get(workspace, workspace)
    if excel:
        return sheets.operator_file(ctx, "changes", rows, org_id=org_id)
    return {"items": rows, "total": total}


def staff_rows(
    ctx: Operator,
    org_id: UUID,
    q: str,
    role: str | None,
    site_id: UUID | None,
    enabled: bool | None,
    connected: bool | None,
    picked: list[UUID] | None,
    limit: int | None = None,
    offset: int = 0,
):
    admins = ctx.conn.execute(
        """WITH accounts AS (SELECT a.id,a.login,a.role,a.enabled,a.site_id,w.name AS site_name,
        (SELECT count(*) FROM fp.sessions s WHERE a.org_id=s.org_id AND a.id=s.admin_id
            AND s.expires_at>now() AND s.login_epoch=g.login_epoch) AS sessions
        FROM fp.admins a JOIN fp.organizations g ON g.id=a.org_id
        LEFT JOIN fp.workplaces w ON w.org_id=a.org_id AND w.id=a.site_id
        WHERE a.org_id=%(org)s AND w.deleted_at IS NULL)
        SELECT *, count(*) OVER() AS total, (SELECT count(*) FROM accounts WHERE role='owner' AND enabled) AS owners
        FROM accounts WHERE (%(role)s::text IS NULL OR role=%(role)s)
            AND (%(picked)s::uuid[] IS NULL OR id=ANY(%(picked)s))
            AND (%(enabled)s::boolean IS NULL OR enabled=%(enabled)s)
            AND (%(site)s::uuid IS NULL OR site_id=%(site)s)
            AND (%(connected)s::bool IS NULL OR (sessions>0)=%(connected)s)
            AND (strpos(lower(login),%(q)s)>0 OR strpos(lower(site_name),%(q)s)>0)
        ORDER BY (role='owner') DESC,login,id LIMIT %(limit)s OFFSET %(offset)s""",
        dict(
            org=org_id,
            limit=limit,
            offset=offset,
            role=role,
            site=site_id,
            enabled=enabled,
            connected=connected,
            picked=picked,
            q=q.strip().lower(),
        ),
    ).fetchall()
    owner_count = admins[0]["owners"] if admins else 0
    total = admins[0]["total"] if admins else 0
    for row in admins:
        del row["total"]
        del row["owners"]
    return admins, owner_count, total


@router.get("/organizations/{org_id}/administrators")
def administrators(
    org_id: UUID,
    ctx: Operator = Depends(operator),
    excel: bool = False,
    q: str = Query("", max_length=80, pattern=r"^[^\x00-\x1f\x7f]*$"),
    role: Literal["owner", "manager", "auditor"] | None = None,
    site_id: UUID | None = None,
    enabled: bool | None = None,
    connected: bool | None = None,
    picked: list[UUID] | None = Query(None, max_length=25),
):
    if picked and not excel:
        raise HTTPException(422, "선택 항목은 Excel 저장 시에만 지정할 수 있습니다.")
    bind(ctx.conn, org_id)
    needed(ctx.conn.execute("SELECT id FROM fp.organizations WHERE id=%s", (org_id,)).fetchone())
    admins, owner_count, _ = staff_rows(ctx, org_id, q, role, site_id, enabled, connected, picked)
    if excel:
        if picked and len(admins) != len(picked):
            raise HTTPException(409, "선택한 관리자가 변경되었습니다. 목록을 다시 확인해 주세요.")
        return sheets.operator_file(ctx, "administrators", admins, org_id=org_id)
    sites = ctx.conn.execute(
        """SELECT id,name,location,enabled FROM fp.workplaces WHERE org_id=%s AND deleted_at IS NULL ORDER BY name""",
        (org_id,),
    ).fetchall()
    result = {"admins": admins, "sites": sites}
    if q or role or site_id or enabled is not None or connected is not None:
        result["owners"] = owner_count
    return result


@router.get("/accounts")
def all_accounts(
    view: Literal["people", "staff"],
    filters: Directory = Depends(),
    role: Literal["owner", "manager", "auditor"] | None = None,
    connected: bool | None = None,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    picked: list[str] | None = Query(None, max_length=25),
    excel: bool = False,
    ctx: Operator = Depends(operator),
    conn: Connection = Depends(tenant_connection, scope="function"),
):
    """Read active organizations one RLS scope at a time without opening admin sessions."""
    staff = view == "staff"
    if (staff and (filters.account or filters.face or filters.expiry)) or (
        not staff and (role or connected is not None)
    ):
        raise HTTPException(422, "계정 종류에 맞는 필터를 선택해 주세요.")
    selection: dict[UUID, list[UUID]] = {}
    if picked:
        if not excel:
            raise HTTPException(422, "선택 항목은 Excel 저장 시에만 지정할 수 있습니다.")
        for key in picked:
            try:
                tenant, person = key.split("/")
                selection.setdefault(UUID(tenant), []).append(UUID(person))
            except ValueError as exc:
                raise HTTPException(422, "선택한 계정을 확인해 주세요.") from exc
    orgs = ctx.conn.execute(
        """SELECT id,name,slug FROM fp.organizations
        WHERE enabled AND (%s OR 'people'=ANY(features))
        ORDER BY lower(name),id""",
        (staff,),
    ).fetchall()
    rows = []
    total = 0
    exportable = True
    skip = 0 if excel else offset
    size = sheets.FETCH_ROWS if excel else limit
    for org in orgs:
        oid = org["id"]
        ids = selection.get(oid)
        if selection and not ids:
            continue
        bind(conn, oid)
        policy = contract_for(conn, oid, missing_status=404)
        if not policy.enabled:
            continue
        criteria = copy(filters)
        if staff:
            bind(ctx.conn, oid)
        else:
            if not policy.has("people") or (criteria.face and not policy.has("face")):
                continue
            if not policy.has("member"):
                if criteria.account in ("linked", "unlinked"):
                    continue
                criteria.account = None
            else:
                criteria.account = criteria.account or "all"

        # Use the window count even for organizations outside this page. Fetch
        # only one row for their count, and never materialize the skipped prefix.
        space = size - len(rows)
        take = space if space and not skip else 1
        if staff:
            batch, _, count = staff_rows(
                ctx, oid, criteria.q, role, None, criteria.enabled, connected, ids, take
            )
        else:
            reader = DirectoryReader(conn, oid, None, policy)
            batch = directory_rows(reader, None, criteria, take, 0, ids)
            count = batch[0]["total"] if batch else 0
        total += count
        if count and not staff and not policy.has("xlsx"):
            exportable = False
            if excel:
                raise HTTPException(403, "Excel을 사용할 수 있는 기관의 사용자만 선택해 주세요.")
        if not space or skip >= count:
            skip = max(0, skip - count)
            continue
        if excel:
            sheets.check_limit(total)
        if skip:
            if staff:
                batch, _, _ = staff_rows(
                    ctx, oid, criteria.q, role, None, criteria.enabled, connected, ids, space, skip
                )
            else:
                batch = directory_rows(reader, None, criteria, space, skip, ids)
            skip = 0
        for row in batch:
            row.pop("total", None)
            if not staff and not excel:
                permissions = row.pop("permissions")
                row["sites"] = [p["site_name"] for p in permissions]
                row["registered"] = (
                    any(
                        p["enrolled"] or p["local_enrolled"] or p["shared_enrolled"]
                        for p in permissions
                    )
                    if policy.has("face")
                    else None
                )
            row.update(
                org_id=oid,
                org_name=org["name"],
                org_address=display_slug(org["slug"]) + ".mvpass.kr",
                exportable=staff or policy.has("xlsx"),
            )
            rows.append(row)
    if excel:
        if picked and len(rows) != len(picked):
            raise HTTPException(409, "선택한 계정이 변경되었습니다. 목록을 다시 확인해 주세요.")
        if not staff:
            sheets.prepare_people(rows)
        return sheets.operator_file(ctx, "administrators" if staff else "people", rows)
    return {"items": rows, "total": total, "exportable": exportable}


def amended(ctx: Operator, org_id: UUID, action: str, subject: str | None = None):
    row = ctx.conn.execute(
        "UPDATE fp.organizations SET revision=revision+1,updated_at=now() WHERE id=%s RETURNING "
        + COLUMNS,
        (org_id,),
    ).fetchone()
    ctx.audit(action, row, subject=subject)
    return row


@router.put("/organizations/{org_id}/administrators/{admin_id}")
def change_admin(
    org_id: UUID, admin_id: UUID, data: AdminChange, ctx: Operator = Depends(operator)
):
    lock_customer(ctx, org_id, data.revision)
    bind(ctx.conn, org_id)
    admin = needed(
        ctx.conn.execute(
            "SELECT login,role,enabled FROM fp.admins WHERE org_id=%s AND id=%s FOR UPDATE",
            (org_id, admin_id),
        ).fetchone()
    )
    if data.action != "logout":
        enabled = data.action == "enable"
        if admin["enabled"] == enabled:
            raise HTTPException(409, "관리자 상태를 다시 확인해 주세요.")
        if (
            not enabled
            and admin["role"] == "owner"
            and not ctx.conn.execute(
                """SELECT 1 FROM fp.admins WHERE org_id=%s AND id<>%s AND enabled AND role='owner'""",
                (org_id, admin_id),
            ).fetchone()
        ):
            raise HTTPException(409, "기관에는 활성 상태인 조직 관리자가 한 명 이상 필요합니다.")
        ctx.conn.execute(
            "UPDATE fp.admins SET enabled=%s WHERE org_id=%s AND id=%s", (enabled, org_id, admin_id)
        )
    ctx.conn.execute("DELETE FROM fp.sessions WHERE org_id=%s AND admin_id=%s", (org_id, admin_id))
    return amended(ctx, org_id, "admin." + data.action, admin["login"])


@router.put("/organizations/{org_id}/settings")
def configure(org_id: UUID, data: SettingsChange, ctx: Operator = Depends(operator)):
    org = lock_customer(ctx, org_id, data.revision)
    args = data.model_dump(exclude={"revision"})
    if all(org[key] == val for key, val in args.items()):
        return org
    row = ctx.conn.execute(
        """UPDATE fp.organizations SET admin_hours=%(admin_hours)s, member_hours=%(member_hours)s,
           qr_seconds=%(qr_seconds)s, advance_days=%(advance_days)s, revision=revision+1,
           updated_at=now() WHERE id=%(org)s RETURNING """
        + COLUMNS,
        {**args, "org": org_id},
    ).fetchone()
    ctx.audit("settings", row)
    return row


@router.put("/organizations/{org_id}/address")
def rename(org_id: UUID, data: Rename, ctx: Operator = Depends(operator)):
    org = lock_customer(ctx, org_id, data.revision)
    if data.previous != org["slug"] or data.slug == org["slug"]:
        raise HTTPException(409, "기존 주소와 새 주소를 확인해 주세요.")
    if ctx.conn.execute(
        "SELECT 1 FROM control.addresses WHERE slug=%s AND org_id<>%s", (data.slug, org_id)
    ).fetchone():
        raise HTTPException(409, "다른 기관에서 사용 중이거나 이미 사용한 주소입니다.")
    row = ctx.conn.execute(
        """UPDATE fp.organizations SET slug=%s,login_epoch=login_epoch+1,revision=revision+1,
            updated_at=now() WHERE id=%s RETURNING """
        + COLUMNS,
        (data.slug, org_id),
    ).fetchone()
    ctx.audit("address", row, subject=org["slug"])
    return row


@router.post("/organizations/{org_id}/logout")
def logout_all(org_id: UUID, data: Revision, ctx: Operator = Depends(operator)):
    lock_customer(ctx, org_id, data.revision)
    ctx.conn.execute("UPDATE fp.organizations SET login_epoch=login_epoch+1 WHERE id=%s", (org_id,))
    return amended(ctx, org_id, "revoked")


@router.get("/account/activity")
def account_activity(request: Request, ctx: Operator = Depends(operator)):
    # Only return the caller's security events. Customer snapshots and session
    # identifiers are deliberately excluded from the result.
    activity = ctx.conn.execute(
        """SELECT action,created_at FROM control.changes
           WHERE operator_id=%s AND org_id IS NULL
           AND action IN ('login','logout','operator.created','operator.password','operator.logout_others',
               'operator.recovery_issued','operator.recovered','operator.joined','operator.end_session')
           ORDER BY id DESC LIMIT 8""",
        (ctx.id,),
    ).fetchall()
    others = ctx.conn.execute(
        """SELECT count(*) AS n FROM control.sessions
           WHERE operator_id=%s AND expires_at>now() AND digest<>%s""",
        (ctx.id, session_hash(request.cookies[COOKIE])),
    ).fetchone()
    return {"expires_at": ctx.expires_at, "other_sessions": others["n"], "activity": activity}


@router.post("/account/logout-others")
def logout_other_sessions(request: Request, ctx: Operator = Depends(operator)):
    digest = session_hash(request.cookies[COOKIE])
    # Serialize competing requests from two different browsers. A session
    # revoked while waiting for the lock must not revoke the surviving one.
    ctx.conn.execute("SELECT id FROM control.operators WHERE id=%s FOR UPDATE", (ctx.id,))
    current = ctx.conn.execute(
        """SELECT 1 FROM control.sessions
           WHERE operator_id=%s AND digest=%s AND expires_at>now()""",
        (ctx.id, digest),
    ).fetchone()
    if not current:
        raise HTTPException(401, "운영자 계정으로 로그인해 주세요.")
    ended = ctx.conn.execute(
        """DELETE FROM control.sessions
           WHERE operator_id=%s AND digest<>%s AND expires_at>now()""",
        (ctx.id, digest),
    ).rowcount
    if ended:
        ctx.audit("operator.logout_others")
    return {"ended": ended}


@router.put("/account/password", status_code=204)
def password_change(
    data: PasswordChange, request: Request, response: Response, ctx: Operator = Depends(operator)
):
    if data.password == data.current or not valid_password(ctx.login, data.password):
        raise HTTPException(422, "아이디와 기존 비밀번호를 제외한 8자 이상을 입력해 주세요.")
    verify_operator(ctx, request, data.current)
    cfg = request.app.state.settings
    ctx.conn.execute(
        "UPDATE control.operators SET password_hash=%s WHERE id=%s",
        (passwords.hash(data.password), ctx.id),
    )
    ctx.conn.execute("DELETE FROM control.sessions WHERE operator_id=%s", (ctx.id,))
    ctx.audit("operator.password")
    response.delete_cookie(
        COOKIE,
        path="/v1/platform",
        httponly=True,
        secure=bool(cfg.platform_origin) or cfg.origin.startswith("https://"),
        samesite="strict",
    )


def verify_operator(ctx: Operator, request: Request, current: str):
    row = needed(
        ctx.conn.execute(
            "SELECT password_hash FROM control.operators WHERE id=%s AND enabled FOR UPDATE",
            (ctx.id,),
        ).fetchone()
    )
    cfg = request.app.state.settings
    bucket = cfg.mac("platform-login", ctx.id.bytes)
    attempts = ctx.conn.execute(
        """INSERT INTO control.attempts(bucket,attempts,reset_at)
           VALUES(%s,1,now()+interval '10 minutes')
           ON CONFLICT(bucket) DO UPDATE SET
           attempts=CASE WHEN control.attempts.reset_at<=now() THEN 1 ELSE control.attempts.attempts+1 END,
           reset_at=CASE WHEN control.attempts.reset_at<=now() THEN now()+interval '10 minutes' ELSE control.attempts.reset_at END
           RETURNING attempts""",
        (bucket,),
    ).fetchone()["attempts"]
    if attempts > 8:
        raise HTTPException(429, "잠시 후 다시 시도해 주세요.")
    try:
        passwords.verify(row["password_hash"], current)
    except VerificationError:
        # Persist the current-password failure counter.
        ctx.conn.commit()
        raise HTTPException(403, "현재 비밀번호를 확인해 주세요.") from None
    ctx.conn.execute("DELETE FROM control.attempts WHERE bucket=%s", (bucket,))
