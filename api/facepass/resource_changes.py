"""Version-checked changes to a specific receipt, never to an arbitrary member's booking."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from psycopg import Connection
from psycopg.types.json import Jsonb
from pydantic import Field, model_validator

from . import (
    applications,
    booking_rules,
    members,
    rentals,
    resource_plan,
    resource_policy,
    room_members,
    room_party,
)
from .auth import Admin, admin
from .db import Scope, connection, needed
from .forms import active_site
from .occupancy import check_capacity
from .schema import Data, Stamp
from .security import epoch

router = APIRouter(tags=["이용 시간 및 수량 변경"])


class Adjustment(Data):
    version: int = Field(ge=1, strict=True)
    action: Literal["change", "extend", "start", "finish", "roster"]
    roster: room_party.Roster | None = Field(default=None, repr=False)
    starts: Stamp | None = None
    ends: Stamp | None = None
    quantity: applications.Units | None = None

    @model_validator(mode="after")
    def inputs(self):
        if (self.action == "roster") != (self.roster is not None):
            raise ValueError("동반자 명단을 확인해 주세요.")
        if self.action == "change":
            if (
                not self.starts
                or not self.ends
                or not 0 < self.ends - self.starts <= 86400
                or not self.quantity
            ):
                raise ValueError("변경할 이용 시간과 수량을 확인하세요.")
        elif any(v is not None for v in (self.starts, self.ends, self.quantity)):
            raise ValueError("시간 및 수량은 변경 처리에만 사용할 수 있습니다.")
        return self


class GuestAdjustment(applications.Receipt, Adjustment):
    pass


class GuestSlots(applications.Receipt, booking_rules.Schedule):
    pass


def member_row(ctx: members.Member, ref: UUID):
    return needed(
        ctx.conn.execute(
            """SELECT * FROM applications WHERE org_id=%s AND site_id=%s AND id=%s AND member_user=%s FOR UPDATE""",
            (ctx.org, ctx.site, ref, ctx.actor),
        ).fetchone()
    )


def staff_row(ctx: Admin, site: UUID, ref: UUID):
    ctx.allow_site(site)
    active_site(ctx, site)
    return needed(
        ctx.conn.execute(
            "SELECT * FROM applications WHERE org_id=%s AND site_id=%s AND id=%s FOR UPDATE",
            (ctx.org, site, ref),
        ).fetchone()
    )


def slot_options(
    ctx: Scope, row: dict, query: booking_rules.Schedule, source: resource_policy.Source
):
    if (query.resource_id, query.kind, query.linked_id) != (
        row["resource_id"],
        row["kind"],
        row["linked_id"],
    ):
        raise HTTPException(409, "변경 대상이 일치하지 않습니다.")
    details = applications.summary(row, epoch())
    if not details.get("change_time"):
        raise HTTPException(409, "현재 시간을 변경할 수 없습니다.")
    return booking_rules.schedule(
        ctx,
        row["site_id"],
        query,
        source=source,
        member=row["member_user"],
        exclude=row["id"],
    )


def reschedule(ctx: Scope, row: dict, data: Adjustment, source: resource_policy.Source):
    site, ref = row["site_id"], row["resource_id"]
    if row["kind"] == "item":
        asset, linked = rentals.lock_items(ctx, site, ref, row["linked_id"])
        _, revision = rentals.effective(ctx, site, ref)
        if not revision:
            raise HTTPException(409, "대여 규칙이 변경되었습니다. 담당자에게 문의해 주세요.")
        loan = rentals.Loan(revision=revision, linked_id=row["linked_id"])
    else:
        asset = applications.resource_lock(ctx, site, ref)
        linked = loan = None
    if not asset["enabled"] or (linked and not linked["enabled"]):
        raise HTTPException(409, "현재 접수가 중지되었습니다.")
    now = epoch()
    rules = resource_plan.controls(row["conditions"])
    linked_rules = resource_plan.controls(row["conditions"].get("linked"))
    if applications.status(row, now) not in ("approved", "pending") or not row["conditions"].get(
        "scheduled"
    ):
        raise HTTPException(409, "이용 전 예약에서만 변경할 수 있습니다.")
    if (row.get("cancel_until") or row["starts"]) <= now:
        raise HTTPException(409, "변경 마감 시간이 지났습니다.")
    if row["changes"] >= rules.change_count:
        raise HTTPException(409, "변경 가능한 횟수를 초과했습니다.")
    if now >= min(row["starts"], data.starts) - rules.change_notice * 60:
        raise HTTPException(409, "변경 마감 시간이 지났습니다.")
    if (data.starts, data.ends) != (row["starts"], row["ends"]) and not rules.change_time:
        raise HTTPException(409, "시간 변경이 허용되지 않습니다.")
    if data.quantity != row["quantity"] and not rules.change_quantity:
        raise HTTPException(409, "수량 변경이 허용되지 않습니다.")
    if (data.starts, data.ends, data.quantity) == (row["starts"], row["ends"], row["quantity"]):
        raise HTTPException(422, "기존 신청과 다른 시간이나 수량을 입력하세요.")
    contact = applications.stored_contact(ctx, row, now) or {}
    plan = resource_plan.evaluate(
        ctx,
        site,
        asset,
        source=source,
        member=row["member_user"],
        quantity=data.quantity,
        starts=data.starts,
        ends=data.ends,
        loan=loan,
        linked=linked,
        answers=contact.get("answers", []),
        consent=rules.token,
        linked_consent=linked_rules.token,
        now=now,
        exclude=row["id"],
        editing=row,
    )
    snapshot = plan.snapshot
    # Editing must never replenish the original modification budget.
    snapshot["change_count"] = min(rules.change_count, snapshot.get("change_count", 0))
    amended = ctx.conn.execute(
        """UPDATE applications SET state=%s,starts=%s,ends=%s,quantity=%s,cancel_until=%s,deadline=%s,
        pickup_until=%s,rental=%s,conditions=%s,changes=changes+1,version=version+1,updated_at=%s
        WHERE org_id=%s AND site_id=%s AND id=%s RETURNING *""",
        (
            "approved" if plan.approved else "pending",
            plan.starts,
            plan.ends,
            data.quantity,
            plan.cancel,
            plan.deadline,
            plan.pickup,
            Jsonb(plan.rental) if plan.rental else None,
            Jsonb(snapshot),
            now,
            ctx.org,
            site,
            row["id"],
        ),
    ).fetchone()
    ctx.audit("application.changed", row["id"], site)
    return applications.summary(amended, now)


def extend(ctx: Scope, row: dict, *, customer: bool):
    info = row["conditions"]
    rules = resource_plan.controls(info)
    site, ref, kind = row["site_id"], row["resource_id"], row["kind"]
    if (
        row["state"] != "in_use"
        or row.get("linked_id")
        or row["extensions"] >= rules.extension_count
    ):
        raise HTTPException(409, "연장할 수 없는 이용 내역입니다.")
    if customer and not rules.self_extend:
        raise HTTPException(409, "담당자에게 이용 연장을 요청해 주세요.")
    asset = applications.resource_lock(ctx, site, ref)
    if not asset["enabled"]:
        raise HTTPException(409, "이용이 중지된 항목은 연장할 수 없습니다.")
    now = epoch()
    if now >= row["ends"] or (
        rules.extension_window and now < row["ends"] - rules.extension_window * 60
    ):
        raise HTTPException(409, "연장 신청 시간이 아닙니다.")
    until = row["ends"] + rules.extension_minutes * 60
    if kind == "item":
        item, _ = rentals.effective(ctx, site, ref)
        if not item:
            raise HTTPException(409, "대여 설정이 변경되었습니다. 담당자에게 문의해 주세요.")
        calendar = item.calendar if info.get("scheduled") or info.get("return_in_hours") else None
    else:
        calendar = booking_rules.effective(ctx, site, ref)
    if (info.get("scheduled") or info.get("return_in_hours")) and not calendar:
        raise HTTPException(409, "운영 설정이 변경되었습니다. 담당자에게 문의해 주세요.")
    if calendar:
        calendar.operating(row["starts"], until)
    affiliation = None
    started = row["started_at"] if not info.get("scheduled") else row["starts"]
    if user := row["member_user"]:
        resource_policy.member_lock(ctx, site, user)
        affiliation = resource_policy.member_info(
            ctx, site, user, now, until if rules.require_valid_until_end else now
        )["affiliation"]
        resource_policy.check_quota(
            ctx,
            site,
            asset,
            user,
            rules.quota,
            row["quantity"] - row["settled"],
            started,
            until,
            now,
            row["id"],
        )
    check_capacity(
        ctx,
        site,
        asset,
        kind,
        row["quantity"] - row["settled"],
        row["ends"],
        until,
        now,
        row["id"],
        controls=rules.model_copy(update={"before": 0}),
        member=row["member_user"],
    )
    info["quote"] = resource_plan.price(rules, row["quantity"], until - started, affiliation)
    loan = row.get("rental")
    if loan:
        loan["duration_minutes"] += rules.extension_minutes
    result = ctx.conn.execute(
        """UPDATE applications SET ends=%s,conditions=%s,rental=%s,updated_at=%s,extensions=extensions+1,version=version+1
          WHERE org_id=%s AND site_id=%s AND id=%s RETURNING *""",
        (until, Jsonb(info), Jsonb(loan) if loan else None, now, ctx.org, site, row["id"]),
    ).fetchone()
    ctx.audit("application.extended", row["id"], site)
    return applications.summary(result, now)


def replace_roster(
    ctx: Scope, row: dict, roster: room_party.Roster, source: resource_policy.Source
):
    site = row["site_id"]
    previous = row["conditions"]
    if row["kind"] != "room" or not previous.get("roster") or row["quantity"] < 2:
        raise HTTPException(409, "이 예약에는 변경 가능한 동반자 명단이 없습니다.")
    asset = applications.resource_lock(ctx, site, row["resource_id"])
    now = epoch()
    if (
        not asset["enabled"]
        or asset["archived"]
        or applications.status(row, now) not in ("approved", "pending")
        or now >= row["starts"]
    ):
        raise HTTPException(409, "이용 시작 전 유효한 예약에서만 명단을 변경할 수 있습니다.")
    rules = booking_rules.effective(ctx, site, asset["id"])
    if not rules or not rules.roster or rules.roster.model_dump(mode="json") != previous["roster"]:
        raise HTTPException(409, "동반자 규칙이 바뀌었습니다. 담당자에게 문의해 주세요.")
    options = rules.roster
    if not options.allow_updates:
        raise HTTPException(409, "동반자 명단 변경을 허용하지 않는 예약입니다.")
    if source != "admin" and now >= row["starts"] - options.change_notice * 60:
        raise HTTPException(
            409, "직접 명단을 변경할 수 있는 기한이 지났습니다. 담당자에게 문의해 주세요."
        )
    options.require_available(ctx)
    room_party.validate(options, roster, row["quantity"])
    contact = needed(applications.stored_contact(ctx, row, now))
    confirmed = room_members.redeem(
        ctx, site, asset["id"], roster, row["member_user"], now, options
    )
    users = [person.user for person in confirmed.values()]
    for user in sorted(users):
        resource_policy.member_lock(ctx, site, user)
    room_members.check(
        ctx,
        site,
        asset,
        row["starts"],
        row["ends"],
        now,
        rules.conditions,
        options,
        users,
        row["id"],
    )
    contact.update(
        companions=room_members.answers(roster, confirmed), party_notice=room_party.NOTICE
    )
    sealed = applications.seal_contact(ctx, site, row["id"], row["kind"], contact)
    ctx.conn.execute(
        "DELETE FROM room_members WHERE org_id=%s AND site_id=%s AND application_id=%s",
        (ctx.org, site, row["id"]),
    )
    room_members.record(ctx, site, row["id"], confirmed, options)
    changed = ctx.conn.execute(
        """UPDATE applications SET contact_box=%s,conditions=%s,
      updated_at=%s,version=version+1 WHERE org_id=%s AND site_id=%s AND id=%s RETURNING *""",
        (sealed, Jsonb(dict(previous, party_verified=len(users))), now, ctx.org, site, row["id"]),
    ).fetchone()
    ctx.audit("room.party_updated", row["id"], site)
    return applications.summary(changed, now)


def adjust(ctx: Scope, row: dict, data: Adjustment, source: resource_policy.Source):
    ctx.contract.require(row["kind"])
    if row["kind"] == "room" and ((row.get("conditions") or {}).get("center")):
        raise HTTPException(
            409, "센터 공간은 현장에서 이용자를 확인합니다. 예약 시간은 취소 후 다시 선택해 주세요."
        )
    if row["kind"] == "visitor" or not row.get("conditions"):
        raise HTTPException(409, "이 신청에 적용할 수 없습니다.")
    if data.version != row["version"]:
        raise HTTPException(409, "신청이 변경되었습니다. 최신 내역을 확인하세요.")
    if data.action != "finish" and row["conditions"].get("verified") and not row["member_user"]:
        raise HTTPException(409, "기존 신청의 회원 자격을 확인할 수 없습니다.")
    if data.action in ("start", "finish"):
        return applications.transition(ctx, row, data.action, public=source != "admin")
    ctx.contract.require(row["kind"] + "_rules")
    if data.roster:
        return replace_roster(ctx, row, data.roster, source)
    if data.action == "extend":
        return extend(ctx, row, customer=source != "admin")
    return reschedule(ctx, row, data, source)


@router.post("/v1/member/applications/{ref}/adjust")
def member_adjust(ref: UUID, data: Adjustment, ctx: members.Member = Depends(members.member)):
    if data.action in ("change", "extend") and not ctx.intake:
        raise HTTPException(403, "회원 웹 접수가 중지되었습니다.")
    return adjust(ctx, member_row(ctx, ref), data, "member")


@router.post("/v1/member/applications/{ref}/slots")
def member_times(
    ref: UUID, data: booking_rules.Schedule, ctx: members.Member = Depends(members.online)
):
    return slot_options(ctx, member_row(ctx, ref), data, "member")


@router.post("/v1/admin/applications/{site}/{ref}/adjust")
def admin_adjust(site: UUID, ref: UUID, data: Adjustment, ctx: Admin = Depends(admin)):
    return adjust(ctx, staff_row(ctx, site, ref), data, "admin")


@router.post("/v1/admin/applications/{site}/{ref}/slots")
def admin_times(site: UUID, ref: UUID, data: booking_rules.Schedule, ctx: Admin = Depends(admin)):
    return slot_options(ctx, staff_row(ctx, site, ref), data, "admin")


@router.post("/v1/apply/adjust")
def guest_adjust(
    data: GuestAdjustment,
    request: Request,
    conn: Connection = Depends(connection, scope="function"),
):
    ctx, _ = applications.open_portal(request, conn, data)
    return adjust(ctx, applications.receipt_row(ctx, data, lock=True), data, "public")


@router.post("/v1/apply/change-slots")
def guest_times(
    data: GuestSlots, request: Request, conn: Connection = Depends(connection, scope="function")
):
    ctx, _ = applications.open_portal(request, conn, data)
    return slot_options(ctx, applications.receipt_row(ctx, data), data, "public")
