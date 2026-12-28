"""Staff follow-up tools keep the same site, event and application locks as a single action."""

from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field

from . import applications, forms
from .auth import Admin, admin
from .db import needed
from .members import Member, member
from .schema import Data
from .security import epoch

router = APIRouter(tags=["행사 회차와 신청 후속 처리"])
KST = ZoneInfo("Asia/Seoul")


class Series(Data):
    event: forms.Event
    until: date
    exclude: list[date] = Field(default_factory=list, max_length=52)


@router.post("/v1/admin/events/weekly", status_code=201)
def repeat(data: Series, ctx: Admin = Depends(admin)):
    event = data.event
    ctx.contract.require("visitor")
    ctx.allow_site(event.site_id)
    forms.active_site(ctx, event.site_id)
    now = epoch()
    if not now - 30 * 86400 <= event.starts <= now + 365 * 86400:
        raise HTTPException(422, "첫 회차는 진행 중이거나 1년 이내에 시작해야 합니다.")
    start = datetime.fromtimestamp(event.starts, KST).date()
    days = (data.until - start).days
    if not 0 <= days < 52 * 7 or event.ends - event.starts > 7 * 86400:
        raise HTTPException(422, "첫 회차부터 최대 52주까지, 서로 겹치지 않게 선택해 주세요.")
    weeks = [start + timedelta(days=i) for i in range(0, days + 1, 7)]
    if len(set(data.exclude)) != len(data.exclude) or not set(data.exclude) <= set(weeks):
        raise HTTPException(422, "회차에 포함된 날짜만 한 번씩 제외할 수 있습니다.")
    offsets = [(day - start).days * 86400 for day in weeks if day not in data.exclude]
    if (
        not offsets
        or event.ends + offsets[0] <= now
        or event.starts + offsets[-1] > now + 365 * 86400
    ):
        raise HTTPException(422, "진행 중이거나 1년 안에 열릴 회차를 남겨 주세요.")
    # Serialize two submissions of the same series, including an overlapping subset.
    ctx.conn.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended(%s,401))",
        (f"{ctx.org}:{event.site_id}:{event.name}:{event.location}",),
    )
    if ctx.conn.execute(
        """SELECT 1 FROM events WHERE org_id=%s AND site_id=%s AND name=%s
             AND location=%s AND starts=ANY(%s) LIMIT 1""",
        (
            ctx.org,
            event.site_id,
            event.name,
            event.location,
            [event.starts + offset for offset in offsets],
        ),
    ).fetchone():
        raise HTTPException(
            409, "같은 이름·장소·시각의 행사가 있습니다. 이미 등록된 회차를 제외해 주세요."
        )
    created = []
    for offset in offsets:
        spec = event.model_copy(
            update={"starts": event.starts + offset, "ends": event.ends + offset}
        )
        created.append(forms.create_event(spec, ctx))
    return {"items": created}


class Target(Data):
    id: UUID
    version: int = Field(ge=1, strict=True)


class Batch(Data):
    kind: Literal["room", "item"]
    rows: list[Target] = Field(min_length=1, max_length=50)


@router.post("/v1/admin/applications/{site}/approve-batch")
def approve_many(site: UUID, data: Batch, ctx: Admin = Depends(admin)):
    ctx.contract.require(data.kind)
    ctx.allow_site(site)
    forms.active_site(ctx, site)
    requests = {}
    for target in data.rows:
        requests.setdefault(target.id, target.version)
    # Process earlier applications first. Never reveal the reason a foreign ID is unavailable.
    candidates = ctx.conn.execute(
        """SELECT * FROM applications WHERE org_id=%s AND site_id=%s AND kind=%s AND id=ANY(%s)
           ORDER BY submitted_at,id FOR UPDATE""",
        (ctx.org, site, data.kind, list(requests)),
    ).fetchall()
    processed = 0
    held = 0
    skipped = len(requests) - len(candidates)
    for row in candidates:
        if row["state"] != "pending" or row["version"] != requests[row["id"]]:
            skipped += 1
            continue
        try:
            # Roll back this row (including linked inventory) if it lost a slot.
            with ctx.conn.transaction():
                applications.transition(ctx, row, "approve")
        except HTTPException as exc:
            if exc.status_code not in (404, 409, 422):
                raise
            held += 1
        else:
            processed += 1
    return {
        "approved": processed,
        "held": held,
        "skipped": skipped,
        "duplicate": len(data.rows) - len(requests),
    }


@router.get("/v1/member/promotions")
def notifications(ctx: Member = Depends(member)):
    ctx.contract.require("visitor")
    rows = ctx.conn.execute(
        """SELECT id,event_name,event_location,starts,ends,promoted_at FROM applications
           WHERE org_id=%s AND site_id=%s AND member_user=%s AND kind='visitor'
             AND promoted_at IS NOT NULL AND state='approved' AND promotion_seen_at IS NULL AND ends>%s
           ORDER BY starts,id LIMIT 10""",
        (ctx.org, ctx.site, ctx.actor, epoch()),
    ).fetchall()
    return {"items": rows}


@router.post("/v1/member/promotions/{ref}/seen", status_code=204)
def read(ref: UUID, ctx: Member = Depends(member)):
    ctx.contract.require("visitor")
    now = epoch()
    needed(
        ctx.conn.execute(
            """UPDATE applications SET promotion_seen_at=coalesce(promotion_seen_at,%s)
           WHERE org_id=%s AND site_id=%s AND member_user=%s AND id=%s AND kind='visitor'
             AND promoted_at IS NOT NULL AND state='approved' AND ends>%s RETURNING id""",
            (now, ctx.org, ctx.site, ctx.actor, ref, now),
        ).fetchone()
    )


@router.post("/v1/admin/applications/{site}/{ref}/follow-up", status_code=204)
def checked(site: UUID, ref: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("visitor")
    ctx.allow_site(site)
    now = epoch()
    needed(
        ctx.conn.execute(
            """UPDATE applications SET promotion_checked_at=%s
           WHERE org_id=%s AND site_id=%s AND id=%s AND kind='visitor' AND promoted_at IS NOT NULL
             AND state='approved' AND ends>%s AND promotion_checked_at IS NULL RETURNING id""",
            (now, ctx.org, site, ref, now),
        ).fetchone()
    )
    ctx.audit("event.follow_up", ref, site)
