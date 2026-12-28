"""The device prompt expires after five minutes. The staff queue survives it."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query

from . import sheets
from .auth import Admin, admin
from .db import needed
from .schema import HELP_LIFETIME, HelpUpdate
from .security import epoch

router = APIRouter(prefix="/v1/admin", tags=["직원 호출"])
CallState = Literal["open", "waiting", "late", "active", "done", "all"]


@router.get("/help-calls")
def calls(
    site_id: UUID | None = None,
    state: CallState = "open",
    limit: int = Query(40, ge=1, le=200),
    offset: int = Query(0, ge=0, le=1000000),
    ctx: Admin = Depends(admin),
    excel: bool = False,
):
    if excel:
        sheets.require(ctx)
        limit, offset = sheets.FETCH_ROWS, 0
    ctx.contract.require("kiosk")
    site = ctx.allow_site(site_id)
    rows = ctx.conn.execute(
        """WITH queue AS (
        SELECT c.id,c.device_id,w.name AS site_name,d.name AS device_name,c.requested_at,
          c.language,c.accepted_at,c.completed_at,
          CASE WHEN c.legacy_accepted THEN '이전 담당자'
               ELSE coalesce(a.login,'서비스 운영 '||left(c.accepted_by::text,8)) END AS handler,
          coalesce(f.login,'서비스 운영 '||left(c.completed_by::text,8)) AS finisher,
          CASE WHEN c.completed_at IS NOT NULL THEN 'done'
               WHEN c.accepted_at IS NOT NULL OR c.legacy_accepted THEN 'active'
               WHEN c.requested_at<=%(cutoff)s OR c.id IS DISTINCT FROM d.help_id THEN 'late'
               ELSE 'waiting' END AS state,
          (c.accepted_by IS NULL OR c.accepted_by=%(actor)s OR c.requested_at<=%(cutoff)s
              OR c.id IS DISTINCT FROM d.help_id) AS can_handle
        FROM help_calls c JOIN devices d ON (d.org_id,d.site_id,d.id)=(c.org_id,c.site_id,c.device_id)
        JOIN workplaces w ON (w.org_id,w.id)=(c.org_id,c.site_id)
        LEFT JOIN admins a ON (a.org_id,a.id)=(c.org_id,c.accepted_by)
        LEFT JOIN admins f ON (f.org_id,f.id)=(c.org_id,c.completed_by)
        WHERE c.org_id=%(org)s AND (%(site)s::uuid IS NULL OR c.site_id=%(site)s))
        SELECT *,count(*) OVER() total FROM queue
        WHERE %(state)s='all' OR (%(state)s='open' AND state<>'done') OR state=%(state)s
        ORDER BY (state='done'),requested_at DESC,id LIMIT %(limit)s OFFSET %(offset)s""",
        dict(
            site=site,
            org=ctx.org,
            actor=ctx.actor,
            cutoff=epoch() - HELP_LIFETIME,
            state=state,
            limit=limit,
            offset=offset,
        ),
    ).fetchall()
    if excel:
        return sheets.admin_file(ctx, "calls", site, rows)
    total = rows[0]["total"] if rows else 0
    for row in rows:
        row.pop("total")
    return dict(total=total, items=rows)


@router.post("/help-calls/{device_id}", status_code=204)
def handoff(device_id: UUID, data: HelpUpdate, ctx: Admin = Depends(admin)):
    update_call(ctx, device_id, data, live_only=False, now=epoch())


def update_call(ctx: Admin, device_id: UUID, data: HelpUpdate, *, live_only: bool, now: int):
    ctx.contract.require("kiosk")
    device = needed(
        ctx.conn.execute(
            """SELECT site_id,help_id,help_at,state FROM devices
        WHERE org_id=%s AND id=%s FOR UPDATE""",
            (ctx.org, device_id),
        ).fetchone()
    )
    site = ctx.allow_site(device["site_id"])
    live = device["help_id"] == data.id and device["help_at"] > now - HELP_LIFETIME
    if live_only and (not live or device["state"] != "paired"):
        raise HTTPException(409, "이미 종료된 호출입니다. 다시 확인해 주세요.")
    key = (ctx.org, site, device_id, data.id)
    call = needed(
        ctx.conn.execute(
            """SELECT accepted_by,legacy_accepted,completed_at FROM help_calls WHERE
          org_id=%s AND site_id=%s AND device_id=%s AND id=%s FOR UPDATE""",
            key,
        ).fetchone()
    )
    if call["completed_at"] is not None:
        raise HTTPException(409, "이미 처리된 호출입니다.")
    prior = call["accepted_by"]
    if prior and prior != ctx.actor and (live or data.action == "accept"):
        raise HTTPException(409, "다른 담당자가 이미 확인한 호출입니다.")
    if data.action == "accept":
        if prior or call["legacy_accepted"]:
            return
        ctx.conn.execute(
            """UPDATE help_calls SET accepted_at=%s,accepted_by=%s
                WHERE org_id=%s AND site_id=%s AND device_id=%s AND id=%s""",
            (now, ctx.actor, *key),
        )
        if live:
            ctx.conn.execute(
                "UPDATE devices SET help_accepted=true WHERE org_id=%s AND site_id=%s AND id=%s AND help_id=%s",
                key,
            )
    else:
        if not prior and not call["legacy_accepted"]:
            raise HTTPException(409, "호출을 먼저 확인해 주세요.")
        ctx.conn.execute(
            """UPDATE help_calls SET completed_at=%s,completed_by=%s
              WHERE org_id=%s AND site_id=%s AND device_id=%s AND id=%s""",
            (now, ctx.actor, *key),
        )
        ctx.conn.execute(
            """UPDATE devices SET help_id=NULL,help_language=NULL,help_at=NULL,help_accepted=false
             WHERE org_id=%s AND site_id=%s AND id=%s AND help_id=%s""",
            key,
        )
    ctx.audit("device.help_" + data.action, device_id, site)
