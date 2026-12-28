"""Private receipt lookup, branch service desk and signed personal visit history."""

import hmac
from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from psycopg import Connection
from pydantic import Field

from .applications import public_limit
from .auth import Admin, admin
from .db import connection, needed
from .member_recovery import Redeem
from .members import Member, member
from .membership import manage, pending, proof, resolve_scope
from .schema import Data
from .security import epoch
from .tenants import check_origin
from .visits import visit_seal

router = APIRouter(tags=["가입 확인과 내 출석"])


@router.get("/v1/member/service-desk")
def help_desk(request: Request, conn: Connection = Depends(connection, scope="function")):
    ctx = resolve_scope(request, conn)
    return conn.execute(
        """SELECT name,help_phone,coalesce(nullif(help_desk,''),CASE WHEN signup_open THEN location ELSE '' END) AS help_desk
        FROM workplaces WHERE org_id=%s AND enabled AND deleted_at IS NULL
        AND (help_phone<>'' OR help_desk<>'' OR signup_open) ORDER BY name,id""",
        (ctx.org,),
    ).fetchall()


@router.post("/v1/member/signup-status")
def status(data: Redeem, request: Request):
    check_origin(request)
    with request.app.state.pool.connection() as conn:
        ctx = resolve_scope(request, conn)
        public_limit(ctx, ctx.org)
        row = conn.execute(
            """SELECT r.expires_at,
           CASE WHEN m.id IS NULL OR NOT w.enabled OR w.deleted_at IS NOT NULL THEN 'closed'
             WHEN m.user_id IS NOT NULL THEN 'approved'
             WHEN r.follow_up IS NOT NULL THEN 'follow_up' ELSE 'pending' END AS state,
           r.follow_up,w.name,w.help_phone,coalesce(nullif(w.help_desk,''),CASE WHEN w.signup_open THEN w.location ELSE '' END) AS help_desk
           FROM signup_receipts r JOIN workplaces w ON (r.org_id,r.site_id)=(w.org_id,w.id)
           LEFT JOIN web_members m ON (r.org_id,r.site_id,r.account_id)=(m.org_id,m.site_id,m.id)
           WHERE r.org_id=%s AND r.digest=%s AND r.expires_at>%s""",
            (ctx.org, proof(ctx, data.code), epoch()),
        ).fetchone()
        if row:
            if row["state"] in ("closed", "approved"):
                return {"state": row["state"]}
            return row
    raise HTTPException(404, "확인 코드가 다르거나 조회 기간이 지났습니다.")


class FollowUp(Data):
    reason: Literal["identity", "consent", "information", "visit"] | None = Field(...)


@router.put("/v1/admin/members/{site}/{ref}/follow-up", status_code=204)
def follow_up(site: UUID, ref: UUID, data: FollowUp, ctx: Admin = Depends(admin)):
    manage(ctx, site)
    pending(ctx, site, ref)
    needed(
        ctx.conn.execute(
            """UPDATE signup_receipts SET follow_up=%s
        WHERE org_id=%s AND site_id=%s AND account_id=%s AND expires_at>%s RETURNING expires_at""",
            (data.reason, ctx.org, site, ref, epoch()),
        ).fetchone()
    )
    ctx.audit("membership.follow_up" if data.reason else "membership.resumed", ref, site)


@router.get("/v1/member/visits")
def visits(
    day: date | None = None, offset: int = Query(0, ge=0, le=1000000), ctx: Member = Depends(member)
):
    purposes = ctx.contract.purposes
    if not purposes:
        raise HTTPException(403, "이 기관에서는 출석 내역을 제공하지 않습니다.")
    rows = ctx.conn.execute(
        """SELECT v.*,b.service,count(*) OVER() AS total
        FROM active_visits v LEFT JOIN reservations b
        ON (v.org_id,v.site_id,v.user_id,v.reservation_id)=(b.org_id,b.site_id,b.user_id,b.id)
        WHERE v.org_id=%(org)s AND v.site_id=%(site)s AND v.user_id=%(user)s
        AND (%(day)s::date IS NULL OR v.day=%(day)s) AND v.purpose=ANY(%(purposes)s)
        ORDER BY v.moment DESC,v.id LIMIT 20 OFFSET %(offset)s""",
        dict(org=ctx.org, site=ctx.site, user=ctx.actor, day=day, purposes=purposes, offset=offset),
    ).fetchall()
    items = []
    for row in rows:
        if not hmac.compare_digest(row["seal"], visit_seal(ctx.cfg, row)):
            raise HTTPException(409, "이용 내역을 확인할 수 없습니다. 담당자에게 문의하세요.")
        items.append(
            {key: row[key] for key in ("id", "moment", "purpose", "mode", "day", "service")}
        )
    return {"site": ctx.site_name, "items": items, "total": rows[0]["total"] if rows else 0}
