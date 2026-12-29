"""Evaluate resource requests once, using server time and verified membership."""

from dataclasses import dataclass
from uuid import UUID

from fastapi import HTTPException

from . import booking_rules, rentals, room_members, room_party, timetable
from . import resource_policy as policy
from .db import Scope
from .occupancy import check_capacity
from .resource_policy import Conditions, Source


@dataclass
class Plan:
    starts: int
    ends: int
    approved: bool = False
    started: int | None = None
    pickup: int | None = None
    deadline: int | None = None
    cancel: int | None = None
    rental: dict | None = None
    snapshot: dict | None = None
    companions: dict[str, room_members.Verified] | None = None


def controls(snapshot: dict | None) -> Conditions:
    return Conditions.model_validate(
        {k: v for k, v in (snapshot or {}).items() if k in Conditions.model_fields}
    )


def cancellation_window(row: dict, rules: Conditions, now: int, public: bool) -> dict:
    """Reopen only seats actually held. Keep deadlines fixed across subsequent edits."""
    if row["kind"] != "room" or not (
        row["state"] == "approved" or (row["state"] == "pending" and rules.hold_pending)
    ):
        return {}
    window = {}
    if rules.reopen_delay:
        window["reopen_at"] = now + rules.reopen_delay * 60
    if public and row.get("member_user") and rules.rebook_delay:
        window["rebook_at"] = now + rules.rebook_delay * 60
    return window


def arrival(info: dict | None, starts: int, ends: int):
    late = (info or {}).get("arrive_after", 0)
    return min(ends, starts + late * 60) if late else None


def price(
    config: Conditions,
    quantity: int,
    seconds: int,
    affiliation: str | None,
    linked: Conditions | None = None,
    linked_count: int = 1,
):
    quotes = [config.cost.quote(quantity, seconds, affiliation)]
    if linked:
        quotes.append(linked.cost.quote(linked_count, seconds, affiliation))
    valid = [p for p in quotes if p]
    if not valid:
        return None
    return {key: sum(p[key] for p in valid) for key in ("base", "amount", "deposit")}


def evaluate(
    ctx: Scope,
    site: UUID,
    resource: dict,
    *,
    source: Source,
    member: UUID | None,
    quantity: int,
    starts: int,
    ends: int,
    loan: rentals.Loan | None,
    linked: dict | None,
    answers: list[dict],
    consent: str | None,
    linked_consent: str | None,
    now: int,
    exclude: UUID | None = None,
    editing: dict | None = None,
    preview: booking_rules.Rules | rentals.Rules | None = None,
    example_group: str | None = None,
    walk_in: bool = False,
    boundary: bool = False,
    expected_end: int | None = None,
    roster: room_party.Roster | None = None,
) -> Plan:
    ref = resource["id"]
    kind = resource["kind"]
    plan = Plan(starts, ends)
    room = item = extra = None
    linked_rules = Conditions()
    linked_count = 0
    is_loan = kind == "item"
    if not is_loan:
        room = (
            preview
            if isinstance(preview, booking_rules.Rules)
            else booking_rules.effective(ctx, site, ref)
        )
    else:
        item, revision = (
            (preview, 1)
            if isinstance(preview, rentals.Rules)
            else rentals.effective(ctx, site, ref)
        )
        if item and (not loan or revision != loan.revision):
            raise HTTPException(409, "대여 조건이 바뀌었습니다. 물품을 다시 선택해 주세요.")
        if not item and loan:
            raise HTTPException(
                422 if starts else 409, "현재 등록된 물품 대여 방식을 확인해 주세요."
            )
    if walk_in:
        ctx.contract.require("frontdesk")
        if (
            source != "kiosk"
            or not room
            or not room.walk_in
            or not room.automatic
            or not room.same_day
            or room.notice
            or editing
        ):
            raise HTTPException(409, "현재 이 장소는 현장에서 바로 이용할 수 없습니다.")
        starts, ends = (
            now,
            room.immediate_end(now, ends - starts, ctx.contract.advance_days, boundary=boundary),
        )
        if expected_end is not None and ends != expected_end:
            raise HTTPException(
                409, "신청 중 종료 시각이 바뀌었습니다. 이용 시간을 다시 선택해 주세요."
            )
        plan.starts, plan.ends, plan.started = starts, ends, now
    policy_roster = room.roster if room else None
    if policy_roster:
        policy_roster.require_available(ctx)
        if quantity > policy_roster.maximum + 1:
            raise HTTPException(422, f"동반자는 최대 {policy_roster.maximum}명입니다.")
    if editing:
        saved = (editing.get("conditions") or {}).get("roster")
        if saved != (policy_roster.model_dump(mode="json") if policy_roster else None):
            raise HTTPException(409, "동반자 규칙이 바뀌었습니다. 새로 신청해 주세요.")
        if saved and quantity != editing["quantity"]:
            raise HTTPException(409, "동반자 명단과 함께 인원을 변경해 주세요.")
    elif preview is None:
        room_party.validate(policy_roster, roster, quantity)
    if not room and not item:
        if editing:
            raise HTTPException(409, "이용 규칙이 바뀌었습니다. 담당자에게 문의해 주세요.")
        check_capacity(ctx, site, resource, kind, quantity, starts, ends, now, member=member)
        return plan
    verified = member is not None or (preview is not None and example_group is not None)
    rules = item.conditions if item else room.conditions
    rules.check_entry(source, verified, bool(item and item.members_only))
    rules.check_answers(answers, consent)
    rules.check_quantity(quantity, resource["units"])
    calendar = room
    duration = ends - starts
    if item:
        if quantity > item.max_quantity:
            raise HTTPException(409, f"한 번에 최대 {item.max_quantity}개까지 대여할 수 있습니다.")
        if linked:
            extra, _ = rentals.effective(ctx, site, linked["id"])
        rentals.verify_link(item, loan.linked_id, extra)
        linked_count = quantity if item.link_per_unit else 1
        if extra:
            linked_rules = extra.conditions
            linked_rules.check_entry(source, verified, extra.members_only)
            linked_rules.check_answers(answers, linked_consent)
            if linked_count > extra.max_quantity:
                raise HTTPException(409, "연계 물품의 수량 한도를 초과합니다.")
            if (not extra.automatic and item.automatic) or (
                item.mode == "instant" and item.duration_minutes > extra.duration_minutes
            ):
                raise HTTPException(409, "연계 물품의 승인 또는 대여 시간 조건이 맞지 않습니다.")
        instant = item.mode == "instant"
        if instant != (not starts and not ends) or (not instant and ends <= starts):
            raise HTTPException(422, "선택한 대여 방식에 맞게 시간을 지정하세요.")
        if instant:
            duration = item.duration_minutes * 60
        else:
            calendar = item.calendar
        plan.rental = rentals.terms(item, linked, extra, quantity, duration // 60)
        plan.approved = item.automatic
        if instant:
            plan.starts = now
            if plan.rental["self_service"]:
                plan.started = now
            else:
                wait = rules.review_minutes if item.review else 0
                plan.pickup = now + (wait + plan.rental["pickup_minutes"]) * 60
            plan.ends = (plan.pickup or now) + duration
            for limits in (item, extra):
                if limits and limits.calendar:
                    limits.calendar.operating(
                        now, plan.ends if limits.return_in_hours else (plan.pickup or now + 1)
                    )
        else:
            plan.pickup = min(ends, starts + plan.rental["pickup_minutes"] * 60)
            if extra:
                if extra.calendar.interval != calendar.interval:
                    raise HTTPException(409, "연계 물품의 예약 단위가 다릅니다.")
                timetable.validate(extra.calendar, starts, ends, now, ctx.contract.advance_days)
    if calendar:
        if not walk_in:
            timetable.validate(calendar, starts, ends, now, ctx.contract.advance_days)
        plan.approved = calendar.automatic
        plan.cancel = (
            starts - max(calendar.cancel_notice, extra.calendar.cancel_notice if extra else 0) * 60
        )
    if editing:
        plan.approved = editing["state"] == "approved" and not (
            editing.get("conditions") or {}
        ).get("review_changes", True)
    affiliation = example_group
    companions = []
    if roster and policy_roster and preview is None:
        plan.companions = room_members.redeem(ctx, site, ref, roster, member, now, policy_roster)
        companions = [user.user for user in plan.companions.values()]
    elif editing and policy_roster:
        companions = [
            row["user_id"]
            for row in ctx.conn.execute(
                """SELECT user_id FROM room_members WHERE org_id=%s AND site_id=%s AND application_id=%s""",
                (ctx.org, site, editing["id"]),
            )
        ]
        if len(companions) != (editing.get("conditions") or {}).get("party_verified", 0):
            raise HTTPException(409, "동반 회원 자격이 바뀌었습니다. 참여 명단을 확인해 주세요.")
    for person in sorted([*companions, *([member] if member else [])]):
        policy.member_lock(ctx, site, person)
    if member and kind == "room" and not ctx.contract.has("facility_visit"):
        room_members.check_overlaps(
            ctx,
            site,
            [member],
            plan.starts,
            plan.ends,
            now,
            exclude,
            enforce=bool(
                policy_roster and policy_roster.mode != "simple" and policy_roster.block_overlap
            ),
        )
    if companions and policy_roster:
        room_members.check(
            ctx,
            site,
            resource,
            plan.starts,
            plan.ends,
            now,
            rules,
            policy_roster,
            companions,
            exclude,
        )
    if member:
        through = (
            plan.ends
            if rules.require_valid_until_end or linked_rules.require_valid_until_end
            else now
        )
        affiliation = policy.member_info(ctx, site, member, now, through)["affiliation"]
    for asset, conditions, count in (
        (resource, rules, quantity),
        (linked, linked_rules, linked_count),
    ):
        if not asset:
            continue
        if conditions.groups and affiliation not in conditions.groups:
            raise HTTPException(409, "이용할 수 있는 회원 소속을 확인해 주세요.")
        if member:
            policy.check_quota(
                ctx,
                site,
                asset,
                member,
                conditions.quota,
                count,
                plan.starts,
                plan.starts + duration,
                now,
                exclude,
                combined_units=quantity + (linked_count if linked else 0),
                reserved_end=plan.ends,
            )
        total = check_capacity(
            ctx,
            site,
            asset,
            kind,
            count,
            plan.starts,
            plan.ends,
            now,
            exclude,
            controls=conditions,
            member=member,
        )
        if kind == "room" and conditions.review_excess and total > asset["units"]:
            if walk_in:
                raise HTTPException(
                    409,
                    "권장 인원을 초과해 담당자 승인 후 이용할 수 있습니다. 예약으로 신청해 주세요.",
                )
            plan.approved = False
    summary = rules.model_dump(mode="json", exclude_defaults=True)
    summary["scheduled"] = calendar is not None
    if policy_roster:
        summary["roster"] = policy_roster.model_dump(mode="json")
        summary["party_verified"] = len(companions)
        summary["change_quantity"] = False
        if not rules.change_time:
            summary["change_count"] = 0
    if walk_in:
        summary["walk_in"] = True
        summary["walk_end"] = "boundary" if boundary else "duration"
    summary["verified"] = verified
    summary["quote"] = price(
        rules, quantity, duration, affiliation, linked_rules if linked else None, linked_count
    )
    if linked:
        summary["linked"] = linked_rules.model_dump(mode="json", exclude_defaults=True)
        summary["linked_count"] = linked_count
        summary["require_valid_until_end"] = (
            rules.require_valid_until_end or linked_rules.require_valid_until_end
        )
        summary["self_start"] = rules.self_start and linked_rules.self_start
        summary["self_finish"] = rules.self_finish and linked_rules.self_finish
        summary["allow_cancel"] = rules.allow_cancel and linked_rules.allow_cancel
        if extra:
            summary["arrive_before"] = min(rules.arrive_before, linked_rules.arrive_before)
            summary["change_count"] = min(rules.change_count, linked_rules.change_count)
            summary["change_quantity"] = rules.change_quantity and (
                not item.link_per_unit or linked_rules.change_quantity
            )
            summary["change_time"] = rules.change_time and linked_rules.change_time
            if not (summary["change_time"] or summary["change_quantity"]):
                summary["change_count"] = 0
            summary["change_notice"] = max(rules.change_notice, linked_rules.change_notice)
            summary["review_changes"] = rules.review_changes or linked_rules.review_changes
            summary["hold_pending"] = rules.hold_pending or linked_rules.hold_pending
            summary["overdue_grace"] = min(rules.overdue_grace, linked_rules.overdue_grace)
        # Extensions require a single item, even if the companion has been returned.
        summary["extension_count"] = 0
        summary["extension_minutes"] = 0
    if item:
        summary["self_start"] = item.mode == "scheduled" and plan.rental["self_service"]
    if item and item.mode == "instant" and item.calendar:
        summary["return_in_hours"] = item.return_in_hours
    review_limit = min(
        (v for v in (rules.review_minutes, linked_rules.review_minutes) if v), default=0
    )
    if not plan.approved and review_limit:
        plan.deadline = min(now + review_limit * 60, plan.pickup or plan.ends)
    if room and not walk_in:
        cutoff = arrival(summary, plan.starts, plan.ends)
        if cutoff:
            plan.deadline = min(plan.deadline or cutoff, cutoff)
    if editing and plan.cancel is not None and plan.cancel <= now:
        raise HTTPException(409, "변경할 시간의 취소 마감이 지났습니다.")
    plan.snapshot = summary
    return plan


def public_details(row: dict, now: int, state: str):
    data = row.get("conditions") or {}
    result = {"version": row.get("version", 1)}
    if not data:
        return result
    rules = controls(data)
    party = data.get("roster")
    if (
        party
        and party.get("allow_updates")
        and row["quantity"] > 1
        and state in ("approved", "pending")
        and now < row["starts"]
    ):
        result["roster"] = party
        result["roster_until"] = row["starts"] - party["change_notice"] * 60
    arrival_time = row["starts"] - rules.arrive_before * 60
    change_until = min(
        row["starts"] - rules.change_notice * 60, row.get("cancel_until") or row["starts"]
    )
    can_edit = (
        data.get("scheduled")
        and state in ("pending", "approved")
        and now < change_until
        and row["changes"] < rules.change_count
    )
    result.update(
        {
            "cancel_allowed": rules.allow_cancel,
            "change_until": change_until if rules.change_count else None,
            "changes_left": max(0, rules.change_count - row["changes"]),
            "review_changes": rules.review_changes,
            "change_time": bool(can_edit and rules.change_time),
            "change_quantity": bool(can_edit and rules.change_quantity),
            "start_from": arrival_time if data.get("scheduled") else None,
            "deadline": row.get("deadline") or row.get("pickup_until"),
            "self_start": rules.self_start and state == "approved",
            "self_finish": rules.self_finish and state == "in_use",
            "instructions": rules.instructions,
            "quote": data.get("quote"),
            "extensions_left": max(0, rules.extension_count - row["extensions"])
            if state == "in_use"
            else 0,
            "extension_minutes": rules.extension_minutes,
            "extension_window": rules.extension_window,
            "self_extend": rules.self_extend,
            "overdue_grace": rules.overdue_grace,
            "resource_id": row["resource_id"],
            "linked_id": row["linked_id"],
        }
    )
    return result
