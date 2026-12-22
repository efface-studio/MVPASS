"""Space availability in Korean local time. Rules are optional for existing venues."""

from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import Field, model_validator

from .auth import Admin, admin
from .db import Scope, needed
from .forms import active_site
from .schema import Data, Label
from .security import epoch

KST = timezone(timedelta(hours=9))
router = APIRouter(prefix="/v1/admin", tags=["대관 운영 규칙"])
Minute = Annotated[int, Field(ge=0, le=1440, strict=True)]
Notice = Annotated[int, Field(ge=0, le=525600, strict=True)]


class Hours(Data):
    start: Minute
    end: Minute

    @model_validator(mode="after")
    def ordered(self):
        if self.start >= self.end:
            raise ValueError("종료 시각은 시작 시각보다 늦어야 합니다.")
        return self


class Block(Hours):
    day: date
    reason: Label | Literal[""] = ""


class Rules(Data):
    # Index 0 is Monday, matching Python date.weekday().
    weekly: list[Hours | None] = Field(min_length=7, max_length=7)
    blocks: list[Block] = Field(max_length=240)
    interval: Literal[10, 15, 20, 30, 60, 90, 120]
    maximum: Minute
    advance_days: int = Field(ge=0, le=365, strict=True)
    same_day: bool = Field(strict=True)
    cutoff: Minute
    notice: Notice
    cancel_notice: Notice
    automatic: bool = Field(strict=True)

    @model_validator(mode="after")
    def validate_rules(self):
        if self.maximum < self.interval or self.maximum % self.interval:
            raise ValueError("최대 이용 시간은 예약 단위의 배수로 설정하세요.")
        if not any(self.weekly) or any(h.end - h.start < self.interval for h in self.weekly if h):
            raise ValueError("예약 단위 이상 운영하는 요일을 선택해 주세요.")
        if not self.same_day and not self.advance_days:
            raise ValueError("당일을 제외하면 사전 예약 기간이 필요합니다.")
        if self.same_day and not self.cutoff:
            raise ValueError("당일 마감 시간을 확인하세요.")
        if self.notice >= (self.advance_days + 1) * 1440:
            raise ValueError("신청 마감이 사전 예약 기간보다 깁니다.")
        return self

    def public(self, cap: int):
        return {
            **self.model_dump(exclude={"blocks", "weekly"}),
            "advance_days": min(cap, self.advance_days),
        }


class Edit(Data):
    revision: int = Field(ge=0, strict=True)
    settings: Rules | None


class Schedule(Data):
    resource_id: UUID
    day: date | None = None


def room(ctx: Scope, site: UUID, ref: UUID, *, enabled=False):
    return needed(
        ctx.conn.execute(
            """SELECT id,name,units FROM resources WHERE org_id=%s AND site_id=%s AND id=%s
           AND kind='room' AND NOT archived AND (enabled OR NOT %s)""",
            (ctx.org, site, ref, enabled),
        ).fetchone()
    )


def rules_at(ctx: Scope, site: UUID, resource: UUID | None):
    row = ctx.conn.execute(
        """SELECT revision,settings FROM booking_rules WHERE org_id=%s AND site_id=%s
           AND resource_id IS NOT DISTINCT FROM %s::uuid""",
        (ctx.org, site, resource),
    ).fetchone()
    return row or {"revision": 0, "settings": None}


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


@router.put("/booking-rules/{site}")
def update(site: UUID, data: Edit, resource_id: UUID | None = None, ctx: Admin = Depends(admin)):
    ctx.contract.require("room", "room_rules")
    ctx.allow_site(site)
    # Serialize with all intake paths, including the first rule for a site.
    if not ctx.workplace(site, lock=True)["enabled"]:
        raise HTTPException(409, "비활성 사업장입니다.")
    if resource_id:
        room(ctx, site, resource_id)
    if data.revision != rules_at(ctx, site, resource_id)["revision"]:
        raise HTTPException(409, "다른 관리자가 대관 설정을 변경했습니다. 다시 불러와 주세요.")
    if data.settings and data.settings.advance_days > ctx.contract.advance_days:
        raise HTTPException(422, f"기관의 사전 신청 한도는 {ctx.contract.advance_days}일입니다.")
    ctx.conn.execute(
        """INSERT INTO booking_rules(org_id,site_id,resource_id,settings) VALUES(%s,%s,%s,%s)
        ON CONFLICT(org_id,site_id,resource_id) DO UPDATE SET settings=excluded.settings,
        revision=booking_rules.revision+1""",
        (
            ctx.org,
            site,
            resource_id,
            Jsonb(data.settings.model_dump(mode="json")) if data.settings else None,
        ),
    )
    ctx.audit(
        "room.rules_updated" if data.settings else "room.rules_reset", resource_id or site, site
    )
    return read(site, resource_id, ctx)


def effective(ctx: Scope, site: UUID, ref: UUID) -> Rules | None:
    if not ctx.contract.has("room", "room_rules"):
        return None
    row = ctx.conn.execute(
        """SELECT settings FROM booking_rules WHERE org_id=%s AND site_id=%s AND settings IS NOT NULL
        AND (resource_id IS NULL OR resource_id=%s) ORDER BY resource_id NULLS LAST LIMIT 1""",
        (ctx.org, site, ref),
    ).fetchone()
    return Rules.model_validate(row["settings"]) if row else None


def describe(ctx: Scope, site: UUID, resources: list[dict]):
    ids = [r["id"] for r in resources if r["kind"] == "room"]
    if not ids or not ctx.contract.has("room", "room_rules"):
        return
    rows = ctx.conn.execute(
        """SELECT resource_id,settings FROM booking_rules WHERE org_id=%s AND site_id=%s AND settings IS NOT NULL
         AND (resource_id IS NULL OR resource_id=ANY(%s))""",
        (ctx.org, site, ids),
    ).fetchall()
    public = {
        r["resource_id"]: Rules.model_validate(r["settings"]).public(ctx.contract.advance_days)
        for r in rows
    }
    for asset in resources:
        if asset["kind"] == "room" and (rules := public.get(asset["id"], public.get(None))):
            asset["booking"] = rules


def midnight(day: date):
    return int(datetime(day.year, day.month, day.day, tzinfo=KST).timestamp())


def window(rules: Rules, day: date, now: int, cap: int) -> tuple[Hours | None, str]:
    current = datetime.fromtimestamp(now, KST)
    diff = (day - current.date()).days
    if diff < 0 or diff > min(cap, rules.advance_days):
        return None, "사전 예약 기간에 해당하는 날짜를 선택하세요."
    if not diff:
        if not rules.same_day:
            return None, "당일 예약은 받지 않습니다."
        if current.hour * 60 + current.minute >= rules.cutoff:
            return None, "오늘 예약은 마감되었습니다."
    hours = rules.weekly[day.weekday()]
    if not hours:
        return None, "휴관일입니다."
    return hours, ""


def validate(rules: Rules, start: int, end: int, now: int, cap: int):
    day = datetime.fromtimestamp(start, KST).date()
    hours, reason = window(rules, day, now, cap)
    if not hours:
        raise HTTPException(422, reason)
    base = midnight(day)
    opening = base + hours.start * 60
    if start < opening or end > base + hours.end * 60:
        raise HTTPException(422, "운영 시간 안에서 이용 시간을 선택하세요.")
    if start < now + rules.notice * 60:
        raise HTTPException(422, "이 시간의 신청이 마감되었습니다.")
    unit = rules.interval * 60
    if (start - opening) % unit or (end - start) % unit or end - start > rules.maximum * 60:
        raise HTTPException(
            422, f"{rules.interval}분 단위로 최대 {rules.maximum}분까지 신청할 수 있습니다."
        )
    if any(
        b.day == day and start < base + b.end * 60 and base + b.start * 60 < end
        for b in rules.blocks
    ):
        raise HTTPException(409, "휴관 또는 이용이 제한된 시간입니다.")


def schedule(ctx: Scope, site: UUID, query: Schedule):
    ctx.contract.require("room", "room_rules")
    ref = query.resource_id
    room(ctx, site, ref, enabled=True)
    rules = effective(ctx, site, ref)
    if not rules:
        raise HTTPException(409, "대관 설정이 바뀌었습니다. 신청 화면을 다시 열어 주세요.")
    now = epoch()
    today = datetime.fromtimestamp(now, KST).date()
    cap = ctx.contract.advance_days
    day = query.day or today
    _, reason = window(rules, day, now, cap)
    if query.day and reason:
        return {"day": day.isoformat(), "slots": [], "reason": reason}
    last = day if query.day else today + timedelta(days=min(cap, rules.advance_days))
    low, high = midnight(day), midnight(last) + 86400
    periods = ctx.conn.execute(
        """SELECT starts,CASE WHEN state='in_use' AND ends<=%s THEN %s ELSE ends END AS ends
        FROM applications WHERE org_id=%s AND site_id=%s AND resource_id=%s
        AND state IN ('approved','in_use') AND starts<%s AND (ends>%s OR (state='in_use' AND ends<=%s))
        ORDER BY starts""",
        (now, high, ctx.org, site, ref, high, low, now),
    ).fetchall()
    busy = {}
    for b in rules.blocks:
        if day <= b.day <= last:
            base = midnight(b.day)
            busy.setdefault(b.day, []).append((base + b.start * 60, base + b.end * 60))
    for row in periods:
        first = max(day, datetime.fromtimestamp(row["starts"], KST).date())
        while first <= last and midnight(first) < row["ends"]:
            busy.setdefault(first, []).append((row["starts"], row["ends"]))
            first += timedelta(days=1)
    while day <= last:
        hours, reason = window(rules, day, now, cap)
        if hours:
            base = midnight(day)
            unit = rules.interval * 60
            close = base + hours.end * 60
            slots = []
            # Walk backwards to compute the longest contiguous end at each start.
            limit = close - (hours.end - hours.start) * 60 % unit
            for start in reversed(range(base + hours.start * 60, limit, unit)):
                if start < now + rules.notice * 60:
                    break
                if any(start < end and begin < start + unit for begin, end in busy.get(day, ())):
                    limit = start
                elif start <= now + cap * 86400:
                    slots.append([start, min(limit, start + rules.maximum * 60)])
            if slots:
                return {
                    "day": day.isoformat(),
                    "slots": slots[::-1],
                    "reason": "",
                    "interval": rules.interval,
                }
        day += timedelta(days=1)
    return {
        "day": (query.day or today).isoformat(),
        "slots": [],
        "reason": "선택한 날짜에 예약 가능한 시간이 없습니다."
        if query.day
        else "예약 기간 내에 가능한 시간이 없습니다.",
    }


@router.post("/booking-slots/{site}")
def staff_slots(site: UUID, data: Schedule, ctx: Admin = Depends(admin)):
    ctx.allow_site(site)
    active_site(ctx, site)
    return schedule(ctx, site, data)
