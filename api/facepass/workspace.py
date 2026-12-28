"""Run the existing organization workflows as an authenticated platform operator."""

import hmac
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute, iter_route_contexts
from psycopg import Connection

from .auth import Admin, admin
from .db import bind, connection, needed
from .features import contract_for
from .platform_console import Operator, operator

PREFIX = "/v1/platform/organizations/{workspace_org}/workspace"
router = APIRouter(prefix=PREFIX, tags=["운영자 기관 업무"])


def scope(
    request: Request,
    workspace_org: UUID,
    staff: Operator,
    conn: Connection,
    *,
    opening: bool,
) -> Admin:
    # The control connection only resolves the actor. The business transaction
    # has the same RLS and organization lock as a regular admin request.
    bind(conn, workspace_org)
    policy = contract_for(conn, workspace_org, missing_status=404)
    org = needed(
        conn.execute(
            "SELECT name,slug,login_epoch FROM organizations WHERE id=%s", (workspace_org,)
        ).fetchone()
    )
    if not policy.enabled:
        raise HTTPException(403, "일시 중지된 기관입니다. 기관 설정에서 이용을 재개해 주세요.")

    bind(staff.conn, workspace_org)
    if opening:
        staff.conn.execute(
            """INSERT INTO control.workspace_actors(org_id,operator_id) VALUES (%s,%s)
            ON CONFLICT (org_id,operator_id) DO NOTHING""",
            (workspace_org, staff.id),
        )
    actor = staff.conn.execute(
        "SELECT id FROM control.workspace_actors WHERE org_id=%s AND operator_id=%s",
        (workspace_org, staff.id),
    ).fetchone()
    if not actor:
        raise HTTPException(403, "기관 목록에서 관리할 기관을 선택해 주세요.")

    # No tenant session is issued. Bind the tab to the platform session,
    # organization and revocation epoch, including for reads and exports.
    return Admin(
        conn,
        request.app.state.settings,
        workspace_org,
        actor["id"],
        None,
        "owner",
        staff.login,
        org["name"],
        org["slug"],
        f"workspace/{staff.csrf}/{workspace_org}/{actor['id']}/{org['login_epoch']}",
        staff.expires_at,
        contract=policy,
        platform=True,
    )


@router.post("")
def open_workspace(
    request: Request,
    workspace_org: UUID,
    staff: Operator = Depends(operator),
    conn: Connection = Depends(connection, scope="function"),
):
    ctx = scope(request, workspace_org, staff, conn, opening=True)
    staff.conn.execute(
        """INSERT INTO control.changes(operator_id,org_id,action)
        VALUES (%s,%s,'workspace.opened')""",
        (staff.id, workspace_org),
    )
    return ctx.public()


def authorize(
    request: Request,
    workspace_org: UUID,
    staff: Operator = Depends(operator),
    conn: Connection = Depends(connection, scope="function"),
):
    ctx = scope(request, workspace_org, staff, conn, opening=False)
    if not hmac.compare_digest(
        request.headers.get("x-workspace", "").encode(), ctx.csrf().encode()
    ):
        raise HTTPException(403, "관리 중인 기관을 다시 확인해 주세요.")
    # The audit trigger ignores ordinary kiosk traffic and tenant admins.
    # The setting expires with this transaction, even when the pool reuses it.
    conn.execute("SELECT set_config('fp.workspace_actor', %s, true)", (str(ctx.actor),))
    request.state.workspace_admin = ctx


def requires_admin(dependency: Dependant) -> bool:
    return dependency.call is admin or any(requires_admin(d) for d in dependency.dependencies)


def include_workspace(app: FastAPI):
    # Copy only tenant business endpoints, retaining nested club routes and
    # binary response types. Login and logout always belong to the operator.
    app.include_router(router)
    shared = APIRouter(prefix=PREFIX, dependencies=[Depends(authorize)])
    for item in iter_route_contexts(app.routes):
        if not item.path.startswith("/v1/admin/") or item.path in (
            "/v1/admin/login",
            "/v1/admin/activate",
            "/v1/admin/logout",
        ):
            continue
        route = item.original_route
        if not isinstance(route, APIRoute) or not requires_admin(route.dependant):
            continue
        shared.add_api_route(
            item.path.removeprefix("/v1/admin"),
            route.endpoint,
            methods=route.methods,
            status_code=route.status_code,
            response_class=route.response_class,
            response_model=route.response_model,
            dependencies=route.dependencies,
            name="workspace_" + route.name,
        )
    app.include_router(shared)
