"""Time-sensitive application work. Names and answers stay on the authorized detail page."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from . import sheets
from .auth import Admin, admin
from .features import KINDS
from .security import epoch

router = APIRouter(prefix="/v1/admin", tags=["처리할 신청"])
Topic = Literal["late", "pickup", "pending", "due", "entry", "missed"]
WINDOW = 1800
RECENT = 86400


@router.get("/application-work")
def work(
    site_id: UUID | None = None,
    topic: Topic | None = None,
    offset: int = Query(0, ge=0, le=1000000),
    limit: int = Query(5, ge=1, le=30),
    ctx: Admin = Depends(admin),
    excel: bool = False,
):
    if excel:
        sheets.require(ctx)
        limit, offset = sheets.FETCH_ROWS, 0
    ctx.contract.require_any(*KINDS)
    site = ctx.allow_site(site_id)
    now = epoch()
    # Build counts and the visible page from a single snapshot, including
    # empty and out-of-range pages. Expiry is exclusive, as in applications.status.
    row = ctx.conn.execute(
        """WITH source AS (
               SELECT a.id,a.site_id,w.name AS site_name,a.kind,a.resource_name,a.quantity,a.state,
                    CASE WHEN a.state='in_use' AND a.kind='item' THEN a.quantity-a.settled END AS remaining,
                    CASE WHEN a.state='in_use' AND a.linked_id IS NOT NULL THEN (a.rental->>'linked_count')::int-a.linked_settled END AS companion_remaining,
                    a.starts,a.ends,a.submitted_at,a.version,
                    a.starts-coalesce((a.conditions->>'arrive_before')::int,0)*60 AS opens,
                    coalesce(a.deadline,a.pickup_until,a.ends) AS cutoff,
                    a.ends+coalesce((a.conditions->>'overdue_grace')::int,0)*60 AS late_at
               FROM applications a JOIN workplaces w ON (a.org_id,a.site_id)=(w.org_id,w.id)
               WHERE a.org_id=%(org)s AND (%(site)s::uuid IS NULL OR a.site_id=%(site)s)
                 AND w.deleted_at IS NULL AND a.kind=ANY(%(kinds)s)
                 AND a.event_id IS NULL AND a.state IN ('approved','in_use','pending')
                 AND (a.state='in_use' OR a.ends>%(history)s)
           ), classified AS (
               SELECT *,CASE
                    WHEN state='in_use' AND late_at<=%(now)s THEN 'late'
                    WHEN state='in_use' AND ends<=%(soon)s THEN 'due'
                    WHEN state='pending' AND cutoff>%(now)s THEN 'pending'
                    WHEN state='approved' AND cutoff<=%(now)s AND cutoff>%(history)s
                         AND kind='item' THEN 'missed'
                    WHEN state='approved' AND cutoff>%(now)s AND opens<=%(now)s
                         THEN CASE WHEN kind='item' THEN 'pickup' ELSE 'entry' END
                    END AS topic FROM source
           ), tasks AS (
               SELECT id,site_id,site_name,kind,resource_name,quantity,remaining,companion_remaining,version,topic,starts,ends,
                      CASE WHEN topic='late' THEN late_at WHEN topic='due' THEN ends
                           ELSE cutoff END AS deadline
               FROM classified WHERE topic IS NOT NULL
           ), selected AS (
               SELECT * FROM tasks WHERE (%(topic)s::text IS NULL OR topic=%(topic)s)
           ), visible AS (
               SELECT * FROM selected
               ORDER BY CASE WHEN topic='late' THEN 0 WHEN topic='missed' THEN 2 ELSE 1 END,
                   deadline,starts,id LIMIT %(limit)s OFFSET %(offset)s
           )
           SELECT (SELECT count(*) FROM selected) AS total,
             coalesce((SELECT jsonb_agg(v) FROM visible v),'[]'::jsonb) AS items,
             coalesce((SELECT jsonb_agg(c) FROM (
                SELECT kind,topic,count(*) AS count FROM tasks GROUP BY kind,topic ORDER BY topic,kind
             ) c),'[]'::jsonb) AS counts""",
        {
            "org": ctx.org,
            "site": site,
            "kinds": ctx.contract.kinds,
            "now": now,
            "soon": now + WINDOW,
            "history": now - RECENT,
            "topic": topic,
            "limit": limit,
            "offset": offset,
        },
    ).fetchone()
    if excel:
        return sheets.admin_file(ctx, "work", site, row["items"])
    return {**row, "now": now, "window_minutes": WINDOW // 60, "history_hours": RECENT // 3600}
