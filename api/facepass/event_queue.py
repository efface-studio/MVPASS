"""Wait-list transitions are serialized by the event row, not a client-side position."""

from uuid import UUID

from fastapi import HTTPException

from .db import Scope, needed


def counts(ctx: Scope, site: UUID, ref: UUID):
    return ctx.conn.execute(
        """SELECT count(*) FILTER(WHERE state IN ('approved','completed')) +
           (SELECT coalesce(sum(headcount),0) FROM desk_visits
             WHERE org_id=%s AND site_id=%s AND event_id=%s) AS occupied,
           count(*) FILTER(WHERE state='pending') AS waiting
           FROM applications WHERE org_id=%s AND site_id=%s AND event_id=%s""",
        (ctx.org, site, ref, ctx.org, site, ref),
    ).fetchone()


def enqueue(ctx: Scope, site: UUID, event: dict, member: UUID | None, consent: bool):
    ref = event["id"]
    if (
        member
        and ctx.conn.execute(
            """SELECT 1 FROM applications WHERE org_id=%s AND site_id=%s AND event_id=%s
           AND member_user=%s AND state IN ('pending','approved','completed') LIMIT 1""",
            (ctx.org, site, ref, member),
        ).fetchone()
    ):
        raise HTTPException(409, "이미 신청한 행사입니다. 본인 신청 내역을 확인해 주세요.")
    current = counts(ctx, site, ref)
    if current["occupied"] < event["units"] and not current["waiting"]:
        return False
    if not ctx.contract.has("frontdesk") or current["waiting"] >= event["wait_limit"]:
        raise HTTPException(409, "행사 정원이 마감되었습니다.")
    if not consent:
        raise HTTPException(409, "정원이 마감되었습니다. 대기 신청 여부를 확인해 주세요.")
    return True


def promote(ctx: Scope, site: UUID, ref: UUID, now: int):
    event = needed(
        ctx.conn.execute(
            "SELECT units,enabled,ends FROM events WHERE org_id=%s AND site_id=%s AND id=%s FOR UPDATE",
            (ctx.org, site, ref),
        ).fetchone()
    )
    if not event["enabled"] or now >= event["ends"]:
        return
    current = counts(ctx, site, ref)
    take = min(event["units"] - current["occupied"], current["waiting"])
    if take <= 0:
        return
    # Existing applicants keep their position after new wait-list signups close.
    rows = ctx.conn.execute(
        """WITH next_up AS (
             SELECT id FROM applications WHERE org_id=%s AND site_id=%s AND event_id=%s AND state='pending'
             ORDER BY queued_at,id LIMIT %s FOR UPDATE
           )
           UPDATE applications a SET state='approved',updated_at=%s,promoted_at=%s,version=version+1
           FROM next_up q WHERE a.org_id=%s AND a.site_id=%s AND a.event_id=%s AND a.id=q.id
             AND a.state='pending' RETURNING a.id""",
        (ctx.org, site, ref, take, now, now, ctx.org, site, ref),
    ).fetchall()
    for row in rows:
        ctx.audit("event.promoted", row["id"], site)


def position(ctx: Scope, row: dict):
    return ctx.conn.execute(
        """SELECT count(*) AS rank FROM applications WHERE org_id=%s AND site_id=%s AND event_id=%s
             AND state='pending' AND (queued_at,id)<=(%s,%s)""",
        (ctx.org, row["site_id"], row["event_id"], row["queued_at"], row["id"]),
    ).fetchone()["rank"]
