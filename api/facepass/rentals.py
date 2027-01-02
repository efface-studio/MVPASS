"""Immediate and scheduled loans use one ledger and opt-in site defaults."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import Field, StrictBool, model_validator

from .auth import Admin, admin
from .db import Scope, needed
from .forms import site_form
from .occupancy import occupied, peak
from .resource_policy import Conditions
from .schema import Data, Label
from .security import epoch
from .timetable import Calendar

router = APIRouter(prefix="/v1/admin", tags=["물품 대여 정책"])
# Never let a request prepared under an inherited policy match a local version.
SITE_VERSION = 1 << 32


class Rules(Data):
    max_quantity: int = Field(ge=1, le=100000, strict=True)
    duration_minutes: int = Field(ge=1, le=43200, strict=True)
    pickup_minutes: int = Field(ge=1, le=1440, strict=True)
    pickup: Label
    return_place: Label
    members_only: StrictBool
    self_service: StrictBool
    linked_ids: list[UUID] = Field(max_length=30)
    link_required: StrictBool = False
    link_per_unit: StrictBool = False
    mode: Literal["instant", "scheduled"] = "instant"
    calendar: Calendar | None = None
    return_in_hours: StrictBool = False
    review: StrictBool = False
    conditions: Conditions = Field(default_factory=Conditions)

    @model_validator(mode="after")
    def valid(self):
        if len(set(self.linked_ids)) != len(self.linked_ids):
            raise ValueError("같은 연계 물품을 두 번 선택할 수 없습니다.")
        if self.link_required and not self.linked_ids:
            raise ValueError("필수 연계 물품을 선택해 주세요.")
        if self.mode == "scheduled" and not self.calendar:
            raise ValueError("예약 대여의 시간표를 설정하세요.")
        if (
            self.mode == "instant"
            and self.review
            and (not self.conditions.review_minutes or self.self_service)
        ):
            raise ValueError("승인 후 인계에는 승인 대기 기한과 직원 인계가 필요합니다.")
        if self.return_in_hours and not self.calendar:
            raise ValueError("반납 시간을 제한하려면 운영 시간표를 설정하세요.")
        if self.conditions.reopen_delay or self.conditions.rebook_delay:
            raise ValueError("취소 후 재개방 대기는 장소 대관에서 설정하세요.")
        if self.conditions.capacity_mode != "strict":
            raise ValueError("물품 대여에는 실제 보유 수량이 적용됩니다.")
        if self.conditions.shared or self.conditions.maximum:
            raise ValueError("물품 수량은 품목별 대여 한도로 설정해 주세요.")
        if self.mode == "instant" and (
            self.conditions.change_count or self.conditions.arrive_before
        ):
            raise ValueError("신청 변경과 사전 수령은 예약 대여에만 적용됩니다.")
        return self

    @property
    def automatic(self):
        return self.calendar.automatic if self.mode == "scheduled" else not self.review

    def public(self, cap: int):
        result = self.model_dump(mode="json", exclude={"calendar", "conditions"})
        result["automatic"] = self.automatic
        result["members_only"] = self.members_only or self.conditions.audience == "members"
        return result


class Edit(Data):
    revision: int = Field(ge=0, strict=True)
    settings: Rules | None


class Loan(Data):
    revision: int = Field(ge=1, strict=True)
    linked_id: UUID | None = None


def stored(ctx: Scope, site: UUID, ref: UUID | None):
    return ctx.conn.execute(
        """SELECT settings,revision FROM rental_rules WHERE org_id=%s AND site_id=%s
        AND resource_id IS NOT DISTINCT FROM %s::uuid""",
        (ctx.org, site, ref),
    ).fetchone() or {"settings": None, "revision": 0}


def effective(ctx: Scope, site: UUID, ref: UUID) -> tuple[Rules | None, int]:
    found = ctx.conn.execute(
        """SELECT resource_id,settings,revision FROM rental_rules WHERE org_id=%s AND site_id=%s
           AND (resource_id=%s OR resource_id IS NULL) AND settings IS NOT NULL
           ORDER BY resource_id NULLS LAST LIMIT 1""",
        (ctx.org, site, ref),
    ).fetchone()
    if not found:
        return None, 0
    ctx.contract.require("item_rules")
    return Rules.model_validate(found["settings"]), found["revision"] + (
        0 if found["resource_id"] else SITE_VERSION
    )


def item(ctx: Scope, site: UUID, ref: UUID, *, enabled=False):
    return needed(
        ctx.conn.execute(
            """SELECT id,name,units,kind,enabled,archived,photo FROM resources WHERE org_id=%s AND site_id=%s AND id=%s
            AND kind='item' AND NOT archived AND (enabled OR NOT %s)""",
            (ctx.org, site, ref, enabled),
        ).fetchone()
    )


@router.get("/rental-rules/{site}")
@router.get("/rental-rules/{site}/{ref}")
def read(site: UUID, ref: UUID | None = None, ctx: Admin = Depends(admin)):
    ctx.contract.require("item", "item_rules")
    ctx.allow_site(site)
    ctx.workplace(site)
    if ref:
        item(ctx, site, ref)
    return {
        **stored(ctx, site, ref),
        "inherited": stored(ctx, site, None)["settings"] if ref else None,
        "limit": ctx.contract.advance_days,
    }


def validate_settings(ctx: Scope, site: UUID, ref: UUID | None, rules: Rules):
    asset = item(ctx, site, ref) if ref else None
    if asset:
        if rules.max_quantity > asset["units"]:
            raise HTTPException(422, "대여 한도는 보유 수량보다 클 수 없습니다.")
        rules.conditions.validate_asset(asset["units"], rules.max_quantity)
    if rules.mode == "scheduled" and rules.calendar.advance_days > ctx.contract.advance_days:
        raise HTTPException(422, f"기관의 사전 신청 한도는 {ctx.contract.advance_days}일입니다.")
    rules.conditions.check_config(
        ctx, site_form(ctx, site, "item"), members_only=rules.members_only
    )
    if rules.linked_ids:
        if not ref:
            raise HTTPException(422, "연계 물품은 품목을 선택한 뒤 설정해 주세요.")
        rows = ctx.conn.execute(
            """SELECT id FROM resources WHERE org_id=%s AND site_id=%s AND kind='item'
                   AND id=ANY(%s) AND id<>%s AND NOT archived""",
            (ctx.org, site, rules.linked_ids, ref),
        ).fetchall()
        if len(rows) != len(rules.linked_ids):
            raise HTTPException(422, "같은 사업장의 다른 물품을 연계해 주세요.")


@router.put("/rental-rules/{site}")
@router.put("/rental-rules/{site}/{ref}")
def update(site: UUID, data: Edit, ref: UUID | None = None, ctx: Admin = Depends(admin)):
    ctx.contract.require("item", "item_rules")
    ctx.allow_site(site)
    if not ctx.workplace(site, lock=True)["enabled"]:
        raise HTTPException(409, "비활성 사업장입니다.")
    if ref:
        item(ctx, site, ref)
    if stored(ctx, site, ref)["revision"] != data.revision:
        raise HTTPException(409, "다른 관리자가 대여 조건을 바꿨습니다. 다시 불러와 주세요.")
    if rules := data.settings:
        validate_settings(ctx, site, ref, rules)
    ctx.conn.execute(
        """INSERT INTO rental_rules(org_id,site_id,resource_id,settings) VALUES(%s,%s,%s,%s)
           ON CONFLICT(org_id,site_id,resource_id) DO UPDATE SET settings=excluded.settings,revision=rental_rules.revision+1""",
        (
            ctx.org,
            site,
            ref,
            Jsonb(rules.model_dump(mode="json", exclude_unset=True)) if rules else None,
        ),
    )
    ctx.audit("item.rules_updated" if rules else "item.rules_reset", ref or site, site)
    return read(site, ref, ctx)


def describe(ctx: Scope, site: UUID, assets: list[dict]):
    items = [r for r in assets if r["kind"] == "item"]
    if not ctx.contract.has("item") or not items:
        return
    rows = ctx.conn.execute(
        """SELECT resource_id,revision,settings FROM rental_rules
        WHERE org_id=%s AND site_id=%s AND (resource_id=ANY(%s) OR resource_id IS NULL) AND settings IS NOT NULL""",
        (ctx.org, site, [r["id"] for r in items]),
    ).fetchall()
    if not rows:
        return
    rules = {
        r["resource_id"]: (
            Rules.model_validate(r["settings"]),
            r["revision"] + (0 if r["resource_id"] else SITE_VERSION),
        )
        for r in rows
    }
    linked = {ref for rule, _ in rules.values() for ref in rule.linked_ids}
    visible = set()
    if linked:
        active = ctx.conn.execute(
            """SELECT id FROM resources WHERE org_id=%s AND site_id=%s AND kind='item'
               AND id=ANY(%s) AND enabled AND NOT archived""",
            (ctx.org, site, list(linked)),
        ).fetchall()
        visible = {r["id"] for r in active}
    now = epoch()
    longest = max(
        (
            r.duration_minutes + r.pickup_minutes + r.conditions.review_minutes
            for r, _ in rules.values()
            if r.mode == "instant"
        ),
        default=0,
    )
    periods = occupied(ctx, site, items, now - 86400, now + longest * 60 + 86400, now)
    for asset in items:
        config = rules.get(asset["id"], rules.get(None))
        if not config:
            continue
        if not ctx.contract.has("item_rules"):
            asset["rental_closed"] = True
            continue
        rule, revision = config
        controls = rule.conditions
        manual = not rule.self_service or rule.review
        duration = (
            rule.duration_minutes
            + (rule.pickup_minutes if manual else 0)
            + (controls.review_minutes if rule.review else 0)
        ) * 60
        stock = max(0, asset["units"] - controls.reserve)
        available = stock
        reason = ""
        if rule.mode == "scheduled":
            asset["booking"] = rule.calendar.public(ctx.contract.advance_days)
        else:
            available = max(
                0,
                stock
                - peak(
                    periods[asset["id"]],
                    now - controls.before * 60,
                    now + duration + controls.after * 60,
                ),
            )
            if rule.calendar:
                try:
                    rule.calendar.operating(
                        now,
                        now + duration
                        if rule.return_in_hours
                        else now + max(1, duration - rule.duration_minutes * 60),
                    )
                except HTTPException as exc:
                    available = 0
                    reason = exc.detail
        asset["rental"] = {
            **rule.public(ctx.contract.advance_days),
            "linked_ids": [str(ref) for ref in rule.linked_ids if ref in visible],
            "revision": revision,
            "available": available,
            "reason": reason,
        }
        asset["conditions"] = controls.public()


def lock_items(ctx: Scope, site: UUID, ref: UUID, linked: UUID | None):
    ids = [ref, linked] if linked else [ref]
    rows = ctx.conn.execute(
        """SELECT id,kind,name,units,archived,enabled FROM resources WHERE org_id=%s AND site_id=%s
            AND id=ANY(%s) ORDER BY id FOR UPDATE""",
        (ctx.org, site, ids),
    ).fetchall()
    if len(rows) != len(ids):
        raise HTTPException(404, "대여 물품을 다시 선택해 주세요.")
    if any(r["kind"] != "item" for r in rows):
        raise HTTPException(409, "대여 가능한 물품을 선택해 주세요.")
    by_id = {r["id"]: r for r in rows}
    return by_id[ref], by_id.get(linked)


def verify_link(rule: Rules, ref: UUID | None, other: Rules | None):
    if not ref and rule.link_required:
        raise HTTPException(409, "함께 사용할 연계 물품을 선택해 주세요.")
    if ref and ref not in rule.linked_ids:
        raise HTTPException(409, "연계 가능한 물품을 선택해 주세요.")
    if other and (other.link_required or other.mode != rule.mode):
        raise HTTPException(409, "같은 대여 방식의 단일 물품을 연계해 주세요.")


def terms(rule: Rules, linked: dict | None, extra: Rules | None, quantity: int, duration: int):
    self_service = rule.self_service and (not linked or bool(extra and extra.self_service))
    return {
        "mode": rule.mode,
        "duration_minutes": duration,
        "pickup_minutes": min(
            rule.pickup_minutes, extra.pickup_minutes if extra else rule.pickup_minutes
        ),
        "self_service": self_service,
        "pickup": rule.pickup,
        "return_place": rule.return_place,
        "linked_name": linked["name"] if linked else None,
        "linked_count": (quantity if rule.link_per_unit else 1) if linked else 0,
    }
