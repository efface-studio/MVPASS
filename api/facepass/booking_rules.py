"""Space availability in Korean local time. Rules are optional for existing venues."""

import hmac
from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg.types.json import Jsonb
from pydantic import Field

from . import booking_impact, center_intervals, occupancy, rentals, room_party
from . import center_spaces as center
from .auth import Admin, admin
from .db import Scope, needed
from .forms import active_site, site_form
from .resource_policy import KST, Conditions, Positive, Source
from .schema import Data, Digest
from .security import epoch
from .timetable import Calendar, Minute, free_hours, midnight, window
from .timetable import validate as validate

router = APIRouter(prefix="/v1/admin", tags=["대관 운영 규칙"])


class Rules(Calendar):
    roster: room_party.Policy | None = None
    walk_in: bool = Field(default=False, strict=True)
    conditions: Conditions = Field(default_factory=Conditions)

    walk_end: Literal["duration", "boundary", "choice"] = "duration"
    walk_minimum: Minute = 0

    def immediate_end(self, now: int, seconds: int, cap: int, *, boundary: bool) -> int:
        """Derive the actual end from the current site's opening, including exception days."""
        if not self.walk_in or not self.same_day or not self.automatic or self.notice:
            raise HTTPException(409, "현재 이 장소는 현장에서 바로 이용할 수 없습니다.")
        if self.walk_end != "choice" and (self.walk_end == "boundary") != boundary:
            raise HTTPException(409, "종료 방식이 바뀌었습니다. 이용 시간을 다시 선택해 주세요.")
        day = datetime.fromtimestamp(now, KST).date()
        hours, reason = window(self, day, now, cap)
        if not hours:
            raise HTTPException(422, reason)
        opening = midnight(day) + hours.start * 60
        if now < opening:
            raise HTTPException(422, "운영 시간이 시작된 후 이용할 수 있습니다.")
        if (
            seconds % (self.interval * 60)
            or not self.minimum_minutes * 60 <= seconds <= self.maximum * 60
        ):
            raise HTTPException(422, "최소 이용 시간과 시간 단위를 확인해 주세요.")
        elapsed = (now - opening) % (self.start_step * 60) if boundary else 0
        until = now + seconds - elapsed
        if until <= now:
            raise HTTPException(409, "선택한 시간대가 이미 끝났습니다. 이용 시간을 늘려 주세요.")
        if until - now < self.walk_minimum * 60:
            raise HTTPException(
                409, f"지금은 최소 {self.walk_minimum}분을 이용할 수 있도록 시간을 선택해 주세요."
            )
        self.operating(now, until)
        return until


class Edit(Data):
    revision: int = Field(ge=0, strict=True)
    settings: Rules | None
    keep_existing: Digest | None = None


class Schedule(Data):
    resource_id: UUID
    day: date | None = None
    kind: Literal["room", "item"] = "room"
    quantity: Positive = 1
    linked_id: UUID | None = None
    from_day: date | None = None
    minutes: Minute = 0


def room(ctx: Scope, site: UUID, ref: UUID, *, enabled=False):
    return needed(
        ctx.conn.execute(
            """SELECT id,name,units,kind,enabled,archived,photo,center_category,center_max_hours FROM resources WHERE org_id=%s AND site_id=%s AND id=%s
           AND kind='room' AND NOT archived AND (enabled OR NOT %s)""",
            (ctx.org, site, ref, enabled),
        ).fetchone()
    )


def center_rules(ctx: Scope, site: UUID, asset: dict, units: center_intervals.Units | None = None):
    ref = asset.get("id")
    if units is None:
        units = center_intervals.lookup(ctx, site, [ref] if ref else [])
    policy = ctx.contract.operations
    return Rules(
        weekly=[shift.model_dump() if shift else None for shift in policy.weekly],
        blocks=[],
        interval=units.effective(ref),
        maximum=center.max_hours(asset) * 60,
        advance_days=min(policy.advance_days, ctx.contract.advance_days),
        same_day=policy.same_day,
        cutoff=policy.cutoff,
        notice=policy.notice,
        cancel_notice=policy.cancel_notice,
        automatic=True,
        conditions=Conditions(
            channels=["member", "kiosk"],
            audience="members",
            arrive_after=policy.release_minutes,
            require_valid_until_end=True,
            review_changes=False,
            instructions=f"키오스크에서 실제 방문을 등록하세요. 시작 {policy.release_minutes}분 후 미이용 예약은 만료됩니다.",
        ),
    )


def rules_at(ctx: Scope, site: UUID, resource: UUID | None):
    if ctx.contract.has("facility_visit"):
        asset = room(ctx, site, resource) if resource else {}
        return {"revision": 0, "settings": center_rules(ctx, site, asset).model_dump(mode="json")}
    row = ctx.conn.execute(
        """SELECT revision,settings FROM booking_rules WHERE org_id=%s AND site_id=%s
           AND resource_id IS NOT DISTINCT FROM %s::uuid""",
        (ctx.org, site, resource),
    ).fetchone()
    return row or {"revision": 0, "settings": None}


def interval_access(ctx: Admin, site: UUID, resource_id: UUID | None, *, write: bool):
    ctx.contract.require("facility_visit", "room", "room_rules")
    ctx.allow_site(site)
    if not ctx.contract.operations.facility_intervals:
        raise HTTPException(403, "기관별 시간 단위 변경이 허용되지 않았습니다.")
    if write:
        if not ctx.workplace(site, lock=True)["enabled"]:
            raise HTTPException(409, "비활성 사업장입니다.")
    else:
        active_site(ctx, site)
    if resource_id:
        room(ctx, site, resource_id)


@router.get("/booking-rules/{site}/interval")
def read_interval(site: UUID, resource_id: UUID | None = None, ctx: Admin = Depends(admin)):
    interval_access(ctx, site, resource_id, write=False)
    units = center_intervals.lookup(ctx, site, [resource_id] if resource_id else [])
    return units.view(ctx, resource_id)


@router.put("/booking-rules/{site}/interval")
def update_interval(
    site: UUID,
    data: center_intervals.Edit,
    resource_id: UUID | None = None,
    ctx: Admin = Depends(admin),
):
    interval_access(ctx, site, resource_id, write=True)
    return center_intervals.save(ctx, site, resource_id, data)


@router.get("/booking-rules/{site}")
def read(site: UUID, resource_id: UUID | None = None, ctx: Admin = Depends(admin)):
    ctx.contract.require("room", "room_rules")
    ctx.allow_site(site)
    active_site(ctx, site)
    if resource_id:
        room(ctx, site, resource_id)
    return {
        **rules_at(ctx, site, resource_id),
        "inherited": rules_at(ctx, site, None)["settings"] if resource_id else None,
        "limit": ctx.contract.advance_days,
    }


def validate_settings(ctx: Scope, site: UUID, resource_id: UUID | None, rules: Rules):
    if rules.roster:
        rules.roster.require_available(ctx)
        if rules.roster.maximum + 1 < rules.conditions.minimum:
            raise HTTPException(422, "신청 최소 인원과 동반자 한도를 확인해 주세요.")
    if rules.walk_in:
        ctx.contract.require("frontdesk")
        if rules.walk_minimum > rules.maximum:
            raise HTTPException(422, "최소 현장 이용 시간은 최대 이용 시간 이하로 설정하세요.")
        if (
            not rules.same_day
            or not rules.automatic
            or rules.notice
            or "kiosk" not in rules.conditions.channels
        ):
            raise HTTPException(
                422,
                "현장 즉시 이용에는 키오스크 접수, 당일 예약, 자동 승인과 사전 마감 0분이 필요합니다.",
            )
    rules.conditions.check_config(ctx, site_form(ctx, site, "room"))
    if resource_id:
        rules.conditions.validate_asset(room(ctx, site, resource_id)["units"])
    if rules.advance_days > ctx.contract.advance_days:
        raise HTTPException(422, f"기관의 사전 신청 한도는 {ctx.contract.advance_days}일입니다.")


def review_change(
    ctx: Admin,
    site: UUID,
    resource_id: UUID | None,
    data: Edit,
    *,
    write: bool,
    offset: int = 0,
) -> booking_impact.Impact:
    ctx.contract.require("room", "room_rules")
    ctx.allow_site(site)
    if ctx.contract.has("facility_visit"):
        raise HTTPException(
            403,
            "센터 공통 규정은 변경할 수 없습니다. 공간별 최대 이용시간과 이용불가 일정을 설정하세요.",
        )
    # The write lock serializes with intake, including the first rule for a site.
    if write:
        if not ctx.workplace(site, lock=True)["enabled"]:
            raise HTTPException(409, "비활성 사업장입니다.")
    else:
        active_site(ctx, site)
    if resource_id:
        room(ctx, site, resource_id)
    current = rules_at(ctx, site, resource_id)
    if data.revision != current["revision"]:
        raise HTTPException(409, "다른 관리자가 대관 설정을 변경했습니다. 다시 불러와 주세요.")
    if data.settings:
        validate_settings(ctx, site, resource_id, data.settings)
    inherited = rules_at(ctx, site, None)["settings"] if resource_id else None
    prior = current["settings"] or inherited
    return booking_impact.conflicts(
        ctx,
        site,
        resource_id,
        data.revision,
        Rules.model_validate(prior) if prior else None,
        data.settings or (Rules.model_validate(inherited) if inherited else None),
        epoch(),
        offset,
    )


@router.post("/booking-rules/{site}/conflicts")
def review(
    site: UUID,
    data: Edit,
    resource_id: UUID | None = None,
    offset: int = Query(default=0, ge=0),
    ctx: Admin = Depends(admin),
):
    return review_change(ctx, site, resource_id, data, write=False, offset=offset)


@router.put("/booking-rules/{site}")
def update(site: UUID, data: Edit, resource_id: UUID | None = None, ctx: Admin = Depends(admin)):
    impact = review_change(ctx, site, resource_id, data, write=True)
    if not hmac.compare_digest(data.keep_existing or "", impact.token or ""):
        raise HTTPException(
            409, "겹치는 예약이 있거나 목록이 변경되었습니다. 예약을 다시 확인해 주세요."
        )
    if impact.total:
        ctx.audit("room.affected_kept", resource_id or site, site)
    ctx.conn.execute(
        """INSERT INTO booking_rules(org_id,site_id,resource_id,settings) VALUES(%s,%s,%s,%s)
        ON CONFLICT(org_id,site_id,resource_id) DO UPDATE SET settings=excluded.settings,
        revision=booking_rules.revision+1""",
        (
            ctx.org,
            site,
            resource_id,
            Jsonb(data.settings.model_dump(mode="json", exclude_unset=True))
            if data.settings
            else None,
        ),
    )
    ctx.audit(
        "room.rules_updated" if data.settings else "room.rules_reset", resource_id or site, site
    )
    return read(site, resource_id, ctx)


def effective(ctx: Scope, site: UUID, ref: UUID) -> Rules | None:
    if ctx.contract.has("facility_visit"):
        ctx.contract.require("room", "room_rules")
        return center_rules(ctx, site, room(ctx, site, ref, enabled=True))
    row = ctx.conn.execute(
        """SELECT settings FROM booking_rules WHERE org_id=%s AND site_id=%s AND settings IS NOT NULL
        AND (resource_id IS NULL OR resource_id=%s) ORDER BY resource_id NULLS LAST LIMIT 1""",
        (ctx.org, site, ref),
    ).fetchone()
    if row:
        ctx.contract.require("room", "room_rules")
        return Rules.model_validate(row["settings"])
    return None


def describe(ctx: Scope, site: UUID, resources: list[dict]):
    ids = [r["id"] for r in resources if r["kind"] == "room"]
    if not ids or not ctx.contract.has("room"):
        return
    if ctx.contract.has("facility_visit"):
        units = center_intervals.lookup(ctx, site, ids)
        for asset in resources:
            if asset["kind"] == "room":
                rules = center_rules(ctx, site, asset, units)
                asset.update(
                    booking=rules.public(ctx.contract.advance_days),
                    conditions=rules.conditions.public(),
                    center={
                        "category": center.category(asset),
                        "max_hours": center.max_hours(asset),
                    },
                )
        return
    rows = ctx.conn.execute(
        """SELECT resource_id,settings FROM booking_rules WHERE org_id=%s AND site_id=%s AND settings IS NOT NULL
         AND (resource_id IS NULL OR resource_id=ANY(%s))""",
        (ctx.org, site, ids),
    ).fetchall()
    public = {r["resource_id"]: Rules.model_validate(r["settings"]) for r in rows}
    for asset in resources:
        if asset["kind"] == "room" and (rules := public.get(asset["id"], public.get(None))):
            if not ctx.contract.has("room_rules"):
                asset["rental_closed"] = True
            else:
                asset["booking"] = rules.public(ctx.contract.advance_days)
                asset["conditions"] = rules.conditions.public()


def reservations(
    ctx,
    site,
    query,
    resource,
    controls,
    low,
    high,
    now,
    *,
    linked=None,
    extra=None,
    linked_count=1,
    exclude=None,
    member: UUID | None = None,
):
    inventory = occupancy.occupied(
        ctx,
        site,
        [resource, linked] if linked else [resource],
        low,
        high,
        now,
        exclude,
        member=member,
    )
    busy = occupancy.blocked(inventory[resource["id"]], resource, query.quantity, controls)
    if linked:
        companion = extra.conditions if extra else Conditions()
        companion.check_quantity(linked_count, linked["units"])
        busy += occupancy.blocked(inventory[linked["id"]], linked, linked_count, companion)
    return busy


def daily_times(rules, day, now, cap, bounds, query, extra=None, not_before=0):
    picks, reason = free_hours(rules, day, now, cap, bounds, minimum=query.minutes)
    if extra and extra.calendar:
        others, _ = free_hours(extra.calendar, day, now, cap, bounds, minimum=query.minutes)
        other_ends = dict(others)
        picks = [
            [start, min(end, other_ends[start])] for start, end in picks if start in other_ends
        ]
        if not picks:
            reason = "연계 물품을 함께 대여할 수 있는 시간이 없습니다."
    required = max(
        rules.minimum_minutes,
        query.minutes,
        extra.calendar.minimum_minutes if extra and extra.calendar else 0,
    )
    picks = [
        [start, end] for start, end in picks if start >= not_before and end - start >= required * 60
    ]
    return picks, required, reason


def available_times(
    ctx: Scope,
    site: UUID,
    query: Schedule,
    resource: dict,
    rules: Calendar,
    controls: Conditions,
    now: int,
    *,
    linked: dict | None = None,
    extra: rentals.Rules | None = None,
    linked_count: int = 1,
    exclude: UUID | None = None,
    not_before: int = 0,
    member: UUID | None = None,
):
    today = datetime.fromtimestamp(now, KST).date()
    cap = ctx.contract.advance_days
    day = query.day or query.from_day or today
    if (day - today).days not in range(0, min(cap, rules.advance_days) + 1):
        return {
            "day": day.isoformat(),
            "slots": [],
            "reason": "사전 예약 기간에 해당하는 날짜를 선택하세요.",
        }
    last = day if query.day else today + timedelta(days=min(cap, rules.advance_days))
    low, high = midnight(day) - 86400, midnight(last) + 172800
    busy = reservations(
        ctx,
        site,
        query,
        resource,
        controls,
        low,
        high,
        now,
        linked=linked,
        extra=extra,
        linked_count=linked_count,
        exclude=exclude,
        member=member,
    )
    reason = ""
    while day <= last:
        _, reason = window(rules, day, now, cap)
        if not reason:
            today_start = midnight(day)
            bounds = [(a, b) for a, b in busy if a < today_start + 86400 and b > today_start]
            picks, required, reason = daily_times(
                rules, day, now, cap, bounds, query, extra, not_before
            )
            if picks:
                return {
                    "day": day.isoformat(),
                    "slots": picks,
                    "reason": "",
                    "interval": rules.interval,
                    "minimum": required,
                }
        day += timedelta(days=1)
    return {
        "day": (query.day or query.from_day or today).isoformat(),
        "slots": [],
        "reason": reason if query.day else "예약 기간 내에 가능한 시간이 없습니다.",
    }


def scheduled_resources(
    ctx: Scope,
    site: UUID,
    query: Schedule,
    *,
    source: Source = "public",
    verified=False,
):
    ctx.contract.require(query.kind, query.kind + "_rules")
    ref = query.resource_id
    linked = extra = None
    linked_count = 1
    members_only = False
    if query.kind == "room":
        if query.linked_id:
            raise HTTPException(422, "연계 물품은 물품 대여에서 선택하세요.")
        asset = room(ctx, site, ref, enabled=True)
        rules = effective(ctx, site, ref)
        if not rules:
            raise HTTPException(409, "대관 설정이 바뀌었습니다. 신청 화면을 다시 열어 주세요.")
        if rules.roster:
            rules.roster.require_available(ctx)
            if query.quantity > rules.roster.maximum + 1:
                raise HTTPException(422, f"동반자는 최대 {rules.roster.maximum}명입니다.")
        controls = rules.conditions
    else:
        asset = rentals.item(ctx, site, ref, enabled=True)
        item, _ = rentals.effective(ctx, site, ref)
        if not item or item.mode != "scheduled" or not item.calendar:
            raise HTTPException(409, "예약 방식이 바뀌었습니다. 물품을 다시 선택해 주세요.")
        controls = item.conditions
        rules = item.calendar
        members_only = item.members_only
        if query.quantity > item.max_quantity:
            raise HTTPException(409, "물품별 한도를 초과합니다.")
        if query.linked_id:
            linked = rentals.item(ctx, site, query.linked_id, enabled=True)
            extra, _ = rentals.effective(ctx, site, query.linked_id)
            linked_count = query.quantity if item.link_per_unit else 1
        rentals.verify_link(item, query.linked_id, extra)
        if extra:
            extra.conditions.check_entry(source, verified, extra.members_only)
            if linked_count > extra.max_quantity or extra.calendar.interval != rules.interval:
                raise HTTPException(409, "연계 물품의 대여 수량이나 시간 단위가 맞지 않습니다.")
    controls.check_entry(source, verified, members_only)
    if query.kind != "room" or not ctx.contract.has("facility_visit"):
        controls.check_quantity(query.quantity, asset["units"])
    if query.minutes and (query.minutes > rules.maximum or query.minutes % rules.interval):
        raise HTTPException(422, "이용 시간과 신청 단위를 확인해 주세요.")
    if query.day and query.from_day:
        raise HTTPException(422, "이용 날짜 또는 검색 시작일 하나만 선택하세요.")
    return asset, rules, controls, linked, extra, linked_count


def schedule(
    ctx: Scope,
    site: UUID,
    query: Schedule,
    *,
    source: Source = "public",
    member: UUID | None = None,
    exclude: UUID | None = None,
):
    asset, rules, controls, linked, extra, linked_count = scheduled_resources(
        ctx, site, query, source=source, verified=member is not None
    )
    return available_times(
        ctx,
        site,
        query,
        asset,
        rules,
        controls,
        epoch(),
        linked=linked,
        extra=extra,
        linked_count=linked_count,
        exclude=exclude,
        member=member,
    )


@router.post("/booking-slots/{site}")
def staff_slots(
    site: UUID, data: Schedule, ctx: Admin = Depends(admin), member_id: UUID | None = None
):
    ctx.allow_site(site)
    active_site(ctx, site)
    if member_id:
        from .resource_policy import member_info

        member_info(ctx, site, member_id, epoch(), epoch())
    return schedule(ctx, site, data, source="admin", member=member_id)
