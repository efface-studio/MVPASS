"""Eligibility, member limits and fee estimates shared by spaces and rentals."""

import hashlib
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import Field, StrictBool, model_validator

from .db import Scope
from .schema import Data, FieldKey, Label

KST = timezone(timedelta(hours=9))
Source = Literal["public", "member", "kiosk", "admin"]
MAX_UNITS = 100000
Limit = Annotated[int, Field(ge=0, le=MAX_UNITS, strict=True)]
Positive = Annotated[int, Field(ge=1, le=MAX_UNITS, strict=True)]
Minutes = Annotated[int, Field(ge=0, le=525600, strict=True)]
Buffer = Annotated[int, Field(ge=0, le=1440, strict=True)]
Amount = Annotated[int, Field(ge=0, le=100000000, strict=True)]
Description = Annotated[str, Field(max_length=500, pattern=r"^[^\x00-\x09\x0b-\x1f\x7f]*$")]


class Criterion(Data):
    key: FieldKey
    allowed: list[Label] = Field(min_length=1, max_length=16)


class Quotas(Data):
    scope: Literal["resource", "kind", "site"] = "resource"
    daily: Limit = 0
    weekly: Limit = 0
    monthly: Limit = 0
    daily_minutes: Limit = 0
    concurrent: Limit = 0
    active_units: Limit = 0
    no_overlap: StrictBool = False
    deny_overdue: StrictBool = False
    cooldown: Minutes = 0

    @property
    def enabled(self) -> bool:
        return any(self.model_dump(exclude={"scope"}).values())


class Cost(Data):
    amount: Amount = 0
    per_minutes: Buffer = 0
    per_unit: StrictBool = False
    deposit: Amount = 0
    discount: int = Field(default=0, ge=0, le=100, strict=True)
    groups: list[Label] = Field(default_factory=list, max_length=24)

    @model_validator(mode="after")
    def valid(self):
        if bool(self.discount) != bool(self.groups) or (self.discount and not self.amount):
            raise ValueError("감면 요금에는 금액, 감면율, 적용 소속이 모두 필요합니다.")
        if self.per_minutes and self.per_minutes < 5:
            raise ValueError("요금 단위는 5분 이상으로 설정하세요.")
        return self

    def quote(self, quantity: int, seconds: int, affiliation: str | None):
        if not self.amount and not self.deposit:
            return None
        units = quantity if self.per_unit else 1
        period = self.per_minutes * 60
        fee = self.amount * units * ((seconds + period - 1) // period if period else 1)
        discount = self.discount if affiliation in self.groups else 0
        return {
            "base": fee,
            "amount": fee * (100 - discount) // 100,
            "discount": discount,
            "deposit": self.deposit * units,
        }


class Conditions(Data):
    require_valid_until_end: StrictBool = False
    channels: list[Source] = Field(
        default_factory=lambda: ["public", "member", "admin", "kiosk"], min_length=1, max_length=4
    )
    audience: Literal["everyone", "members", "guests"] = "everyone"
    groups: list[Label] = Field(default_factory=list, max_length=24)
    criteria: list[Criterion] = Field(default_factory=list, max_length=6)
    instructions: Description = ""
    agreement: Description = ""
    minimum: Positive = 1
    maximum: Limit = 0
    step: Positive = 1
    reserve: Limit = 0
    shared: StrictBool = False
    capacity_mode: Literal["strict", "advisory"] = "strict"
    capacity_ceiling: Limit = 0
    review_excess: StrictBool = False
    before: Buffer = 0
    after: Buffer = 0
    hold_pending: StrictBool = False
    review_minutes: Minutes = 0
    arrive_before: Buffer = 0
    arrive_after: Buffer = 0
    allow_cancel: StrictBool = True
    reopen_delay: Buffer = 0
    rebook_delay: Buffer = 0
    change_count: int = Field(default=0, ge=0, le=99, strict=True)
    change_notice: Minutes = 0
    change_time: StrictBool = True
    change_quantity: StrictBool = True
    review_changes: StrictBool = True
    self_start: StrictBool = False
    self_finish: StrictBool = False
    extension_count: int = Field(default=0, ge=0, le=99, strict=True)
    extension_minutes: Buffer = 0
    extension_window: Buffer = 0
    self_extend: StrictBool = False
    overdue_grace: Buffer = 0
    quota: Quotas = Field(default_factory=Quotas)
    cost: Cost = Field(default_factory=Cost)

    @model_validator(mode="after")
    def consistent(self):
        if len(set(self.channels)) != len(self.channels):
            raise ValueError("신청 경로가 중복됩니다.")
        if len({c.key for c in self.criteria}) != len(self.criteria):
            raise ValueError("하나의 문항에는 한 가지 조건만 지정하세요.")
        if self.capacity_mode == "strict" and (self.capacity_ceiling or self.review_excess):
            raise ValueError("별도 상한과 초과 승인은 권장 인원으로 운영할 때 설정하세요.")
        if self.capacity_mode == "advisory":
            if self.reserve and not self.capacity_ceiling:
                raise ValueError("예비 자리를 지정하려면 실제 수용 상한을 설정하세요.")
            if self.ceiling(MAX_UNITS) < max(self.minimum, self.maximum):
                raise ValueError("한 번에 신청할 인원을 실제 수용 범위 안에서 설정하세요.")
        if self.maximum and self.minimum > self.maximum:
            raise ValueError("최대 수량은 최소 수량 이상으로 설정하세요.")
        if self.change_count and not (self.change_time or self.change_quantity):
            raise ValueError("변경 가능한 대상을 선택하세요.")
        if bool(self.extension_count) != bool(self.extension_minutes):
            raise ValueError("연장 횟수와 1회 연장 시간을 함께 설정하세요.")
        if self.arrive_before > self.before:
            raise ValueError("미리 입장하려면 해당 시간만큼 준비 시간을 확보하세요.")
        if self.rebook_delay:
            if self.audience == "guests":
                raise ValueError("같은 회원의 재신청 제한은 회원 신청을 받을 때만 가능합니다.")
            if self.rebook_delay <= self.reopen_delay or not self.allow_cancel:
                raise ValueError(
                    "직접 취소를 허용하고 회원의 재신청 대기를 전체 대기보다 길게 설정하세요."
                )
        if self.audience == "guests" and (self.groups or self.quota.enabled or self.cost.discount):
            raise ValueError("비회원 전용 설정에 회원 한도나 소속을 지정할 수 없습니다.")
        return self

    @property
    def token(self):
        if self.agreement.strip():
            return hashlib.sha256(self.agreement.encode()).hexdigest()
        return None

    def public(self):
        return {
            **self.model_dump(
                mode="json",
                exclude={
                    "cost",
                    "groups",
                    "criteria",
                    "quota",
                    "hold_pending",
                    "review_minutes",
                    "agreement",
                },
                exclude_defaults=True,
            ),
            "group_restricted": bool(self.groups),
            "agreement": self.agreement,
            "token": self.token,
            "cost": self.cost.model_dump(exclude={"groups"}),
            "quota": self.quota.model_dump(exclude_defaults=True),
        }

    def ceiling(self, units: int) -> int:
        # Retain the application's storage limit even with no venue-specific cap.
        total = (self.capacity_ceiling or MAX_UNITS) if self.capacity_mode == "advisory" else units
        return total - self.reserve

    def request_limit(self, units: int) -> int:
        return min(self.ceiling(units), self.maximum or MAX_UNITS)

    def validate_asset(self, units: int, limit: int = 0):
        if self.capacity_mode == "advisory" and self.ceiling(units) < units:
            raise HTTPException(422, "예비 자리를 뺀 수용 상한이 권장 인원보다 작습니다.")
        if self.minimum > min(self.ceiling(units), limit or MAX_UNITS):
            raise HTTPException(422, "예비 수량을 제외한 신청 가능 수량이 최소 수량보다 작습니다.")
        if self.maximum and self.maximum > self.ceiling(units):
            raise HTTPException(422, "신청 한도가 예비 수량을 제외한 정원을 초과합니다.")

    def check_config(self, ctx: Scope, form: dict, *, members_only=False):
        members = members_only or self.audience == "members"
        if members_only and self.audience == "guests":
            raise HTTPException(422, "비회원 전용과 회원 전용을 동시에 사용할 수 없습니다.")
        if members and not ctx.contract.has("member"):
            raise HTTPException(409, "회원 전용 신청에는 회원 웹 가입·로그인이 필요합니다.")
        if (self.groups or self.quota.enabled or self.require_valid_until_end) and not members:
            raise HTTPException(422, "소속, 자격 기간과 개인별 한도는 회원 전용으로 설정해 주세요.")
        if members and set(self.channels) == {"public"}:
            raise HTTPException(422, "회원 확인이 가능한 신청 경로를 선택하세요.")
        if self.audience == "guests" and set(self.channels) == {"member"}:
            raise HTTPException(422, "비회원이 사용할 수 있는 신청 경로를 선택하세요.")
        validate_criteria(form["fields"], self.criteria)

    def check_quantity(self, quantity: int, units: int):
        if quantity < self.minimum or (quantity - self.minimum) % self.step:
            raise HTTPException(422, f"최소 {self.minimum}부터 {self.step}단위로 신청해 주세요.")
        if quantity > self.request_limit(units):
            raise HTTPException(409, "정원 또는 신청 가능 수량을 초과합니다.")

    def check_entry(self, source: Source, verified: bool, members_only: bool = False):
        if source not in self.channels:
            raise HTTPException(409, "이 경로에서는 신청을 받지 않습니다.")
        if (members_only or self.audience == "members") and not verified:
            raise HTTPException(409, "본인 확인을 마친 회원만 신청할 수 있습니다.")
        if self.audience == "guests" and verified:
            raise HTTPException(409, "비회원 전용입니다. 비회원 신청을 이용해 주세요.")

    def check_answers(self, answers: list[dict], token: str | None):
        if self.token and self.token != token:
            raise HTTPException(409, "최신 이용 조건을 확인한 뒤 동의해 주세요.")
        values = {q["key"]: q["value"] for q in answers}
        for criterion in self.criteria:
            if values.get(criterion.key) not in criterion.allowed:
                raise HTTPException(409, "신청서의 선택 항목이 이용 대상 조건에 맞지 않습니다.")


def validate_criteria(fields: list[dict], gates: list[Criterion]):
    available = {
        q["key"]: q for q in fields if q["kind"] == "select" and q["visible"] and q["required"]
    }
    for gate in gates:
        question = available.get(gate.key)
        if not question or not set(gate.allowed).issubset(question["options"]):
            raise HTTPException(
                409, "이용 대상 조건에 쓰이는 필수 선택 문항과 선택지를 확인해 주세요."
            )


def member_info(ctx: Scope, site: UUID, user: UUID, now: int, end: int) -> dict:
    row = ctx.conn.execute(
        """SELECT u.name,u.affiliation,p.ends FROM users u JOIN access_permissions p
           ON (u.org_id,u.id)=(p.org_id,p.user_id)
           WHERE u.org_id=%s AND p.site_id=%s AND u.id=%s AND u.enabled AND p.enabled
           AND p.starts<=%s AND p.ends>%s FOR SHARE OF u,p""",
        (ctx.org, site, user, now, now),
    ).fetchone()
    if not row or row["ends"] < end:
        raise HTTPException(409, "회원의 사업장 이용 가능 기간을 확인해 주세요.")
    return row


def member_lock(ctx: Scope, site: UUID, member: UUID):
    # Serialize one verified person's requests even when two different assets are booked.
    ctx.conn.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended(%s, 1))", (f"{ctx.org}:{site}:{member}",)
    )


def quota_history(
    ctx: Scope,
    site: UUID,
    person: UUID,
    policy: Quotas,
    first: datetime,
    last: datetime,
    now: int,
    exclude: UUID | None = None,
):
    return ctx.conn.execute(
        """SELECT kind,resource_id,linked_id,starts,ends,state,
                  CASE WHEN member_user=%s THEN quantity ELSE 1 END AS quantity,
                  finished_at,conditions,rental,settled,linked_settled
           FROM applications a WHERE org_id=%s AND site_id=%s AND
            (member_user=%s OR EXISTS (
                SELECT FROM room_members rm WHERE (rm.org_id,rm.site_id,rm.application_id)=(a.org_id,a.site_id,a.id)
                AND rm.user_id=%s AND rm.charge_quota))
           AND kind IN ('room','item') AND state NOT IN ('declined','canceled')
           AND id IS DISTINCT FROM %s::uuid AND
              (state='in_use' OR (state IN ('pending','approved') AND coalesce(deadline,pickup_until,ends)>%s)
                OR (state='completed' AND ((starts>=%s AND starts<%s) OR finished_at>%s)))""",
        (
            person,
            ctx.org,
            site,
            person,
            person,
            exclude,
            now,
            int(first.timestamp()),
            int(last.timestamp()),
            now - policy.cooldown * 60,
        ),
    ).fetchall()


def check_quota(
    ctx: Scope,
    site: UUID,
    asset: dict,
    person: UUID,
    policy: Quotas,
    quantity: int,
    start: int,
    end: int,
    now: int,
    exclude: UUID | None = None,
    *,
    combined_units: int | None = None,
    reserved_end: int | None = None,
    history: list[dict] | None = None,
):
    if not policy.enabled:
        return
    day = datetime.fromtimestamp(start, KST).replace(hour=0, minute=0, second=0, microsecond=0)
    week = day - timedelta(days=day.weekday())
    month = day.replace(day=1)
    following = (month + timedelta(days=32)).replace(day=1)
    first = min(week, month)
    last = max(week + timedelta(days=7), following)
    rows = (
        history
        if history is not None
        else quota_history(ctx, site, person, policy, first, last, now, exclude)
    )
    used = {
        "daily": 0,
        "weekly": 0,
        "monthly": 0,
        "daily_minutes": 0,
        "concurrent": 0,
        "active_units": 0,
    }
    for row in rows:
        if (
            policy.deny_overdue
            and row["state"] == "in_use"
            and now >= row["ends"] + (row["conditions"] or {}).get("overdue_grace", 0) * 60
        ):
            raise HTTPException(409, "기한이 지난 이용 건을 먼저 종료하거나 반납해 주세요.")
        if policy.scope == "resource" and asset["id"] not in (row["resource_id"], row["linked_id"]):
            continue
        if policy.scope == "kind" and row["kind"] != asset["kind"]:
            continue
        main = row["quantity"] - row.get("settled", 0)
        linked = (
            row["rental"]["linked_count"] - row.get("linked_settled", 0) if row["linked_id"] else 0
        )
        count = (
            main + linked
            if policy.scope != "resource"
            else (linked if row["linked_id"] == asset["id"] else main)
        )
        active = row["state"] != "completed"
        if active and count:
            used["concurrent"] += 1
            used["active_units"] += count
            if policy.no_overlap and row["starts"] < (reserved_end or end) and row["ends"] > start:
                raise HTTPException(409, "회원의 다른 신청과 이용 시간이 겹칩니다.")
        elif not active and policy.cooldown and start < row["finished_at"] + policy.cooldown * 60:
            raise HTTPException(409, "이전 이용이 끝난 뒤 대기 시간이 지나야 신청할 수 있습니다.")
        when = datetime.fromtimestamp(row["starts"], KST)
        if day <= when < day + timedelta(days=1):
            used["daily"] += 1
            # The pickup and approval buffers are not chargeable usage.
            used["daily_minutes"] += (row["rental"] or {}).get(
                "duration_minutes", (row["ends"] - row["starts"] + 59) // 60
            )
        if week <= when < week + timedelta(days=7):
            used["weekly"] += 1
        if month <= when < following:
            used["monthly"] += 1
    titles = {
        "daily": "일간 신청 횟수",
        "weekly": "주간 신청 횟수",
        "monthly": "월간 신청 횟수",
        "daily_minutes": "하루 이용 시간",
        "concurrent": "진행 중인 신청 건수",
        "active_units": "진행 중인 신청 수량",
    }
    for key, value in used.items():
        extra = (
            (combined_units if policy.scope != "resource" and combined_units else quantity)
            if key == "active_units"
            else (end - start + 59) // 60
            if key == "daily_minutes"
            else 1
        )
        limit = getattr(policy, key)
        if limit and value + extra > limit:
            raise HTTPException(409, f"회원별 {titles[key]} 한도를 초과합니다.")
