"""Owner/staff policy dry run. No applicant lookup, receipt, mutation or personal data."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, StrictBool

from . import booking_rules, rentals, resource_plan
from .auth import Admin, admin
from .forms import active_site
from .resource_policy import KST, Positive, Source
from .schema import Data, FieldKey, Label, Stamp
from .security import epoch

router = APIRouter(prefix="/v1/admin", tags=["접수 규칙 점검"])


class Scenario(Data):
    resource_id: UUID
    quantity: Positive = 1
    source: Source = "admin"
    verified: StrictBool = False
    affiliation: Label | Literal[""] = ""
    answers: dict[FieldKey, Label] = Field(default_factory=dict, max_length=12)
    starts: Stamp = 0
    ends: Stamp = 0
    agreed: StrictBool = False


class Room(Scenario):
    walk_in: StrictBool = False
    boundary: StrictBool | None = None
    kind: Literal["room"]
    settings: booking_rules.Rules


class Item(Scenario):
    kind: Literal["item"]
    settings: rentals.Rules
    linked_id: UUID | None = None


def check_route(ctx: Admin, site: UUID, data: Scenario):
    if data.source == "admin":
        return
    if data.source == "member":
        if not ctx.contract.has("member", "online") or not ctx.workplace(site)["member_intake"]:
            raise HTTPException(409, "사업장에서 회원 웹 신청을 받지 않습니다.")
        if not data.verified:
            raise HTTPException(409, "회원 웹은 회원 확인이 필요합니다.")
        return
    portal = ctx.conn.execute(
        "SELECT enabled,kiosk_enabled FROM application_portals WHERE org_id=%s AND site_id=%s",
        (ctx.org, site),
    ).fetchone()
    if data.source == "kiosk":
        if not ctx.contract.has("onsite") or not portal or not portal["kiosk_enabled"]:
            raise HTTPException(409, "사업장에서 키오스크 접수를 받지 않습니다.")
        if data.verified and not (ctx.contract.has("kiosk_login") or ctx.contract.has("qr")):
            raise HTTPException(409, "키오스크에서 회원을 확인할 수단이 필요합니다.")
    elif not ctx.contract.has("online") or not portal or not portal["enabled"]:
        raise HTTPException(409, "사업장 온라인 신청 링크가 열리지 않았습니다.")
    elif data.verified:
        raise HTTPException(409, "공개 신청 링크에서는 회원 확인을 할 수 없습니다.")


def result(plan: resource_plan.Plan):
    return {
        "state": "in_use" if plan.started else "approved" if plan.approved else "pending",
        "starts": plan.starts,
        "ends": plan.ends,
        "pickup_until": plan.pickup,
        "deadline": plan.deadline,
        "cancel_until": plan.cancel if plan.snapshot.get("allow_cancel", True) else None,
        "quote": plan.snapshot.get("quote"),
    }


@router.post("/policy-preview/{site}")
def preview(
    site: UUID,
    data: Annotated[Room | Item, Field(discriminator="kind")],
    ctx: Admin = Depends(admin),
):
    ctx.contract.require(data.kind, data.kind + "_rules")
    ctx.allow_site(site)
    active_site(ctx, site)
    rules = data.settings
    ref = data.resource_id
    linked = extra = loan = None
    count = 1
    if isinstance(data, Item):
        resource = rentals.item(ctx, site, ref, enabled=True)
        if data.linked_id:
            linked = rentals.item(ctx, site, data.linked_id, enabled=True)
            extra, _ = rentals.effective(ctx, site, data.linked_id)
            count = data.quantity if rules.link_per_unit else 1
        calendar = rules.calendar if rules.mode == "scheduled" else None
        loan = rentals.Loan(revision=1, linked_id=data.linked_id)
    else:
        resource = booking_rules.room(ctx, site, ref, enabled=True)
        calendar = rules
    now = epoch()

    immediate = isinstance(data, Room) and data.walk_in

    def evaluate(start: int, end: int, walk_in: bool = False):
        return resource_plan.evaluate(
            ctx,
            site,
            resource,
            source=data.source,
            member=None,
            quantity=data.quantity,
            starts=start,
            ends=end,
            loan=loan,
            linked=linked,
            answers=[{"key": key, "value": value} for key, value in data.answers.items()],
            consent=rules.conditions.token if data.agreed else None,
            linked_consent=extra.conditions.token if data.agreed and extra else None,
            now=now,
            preview=rules,
            walk_in=walk_in,
            boundary=walk_in
            and isinstance(data, Room)
            and (
                data.boundary if data.boundary is not None else data.settings.walk_end == "boundary"
            ),
            example_group=data.affiliation if data.verified else None,
        )

    try:
        if isinstance(data, Item):
            rentals.validate_settings(ctx, site, ref, rules)
        else:
            booking_rules.validate_settings(ctx, site, ref, rules)
        check_route(ctx, site, data)
    except HTTPException as err:
        if err.status_code not in (409, 422):
            raise
        return {"allowed": False, "reason": err.detail, "alternative": None}

    if calendar and (
        (not data.starts and not immediate) or not 0 < data.ends - data.starts <= 86400
    ):
        raise HTTPException(422, "점검할 시작과 종료 시각을 같은 운영일 안에서 지정하세요.")
    try:
        return {"allowed": True, "result": result(evaluate(data.starts, data.ends, immediate))}
    except HTTPException as err:
        if err.status_code not in (409, 422):
            raise
        reason = err.detail

    # A suggestion must pass the full evaluation with the original duration.
    alternative = None
    duration = data.ends - data.starts
    if (
        calendar
        and (not immediate or data.source == "kiosk")
        and duration % (calendar.interval * 60) == 0
        and (calendar.minimum_minutes * 60 <= duration <= calendar.maximum * 60)
        and (not extra or extra.mode == "scheduled")
    ):
        try:
            query = booking_rules.Schedule(
                resource_id=ref,
                kind=data.kind,
                quantity=data.quantity,
                minutes=duration // 60,
                from_day=datetime.fromtimestamp(
                    now if immediate else max(now, data.starts), KST
                ).date(),
            )
            picks = booking_rules.available_times(
                ctx,
                site,
                query,
                resource,
                calendar,
                rules.conditions,
                now,
                linked=linked,
                extra=extra,
                linked_count=count,
                not_before=(now if immediate else data.starts) + 1,
            )
            if picks["slots"]:
                candidate = picks["slots"][0][0]
                alternative = result(evaluate(candidate, candidate + duration))
        except HTTPException as err:
            if err.status_code not in (409, 422):
                raise
    return {"allowed": False, "reason": reason, "alternative": alternative}
