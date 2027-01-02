"""One inventory ledger for the slot picker, new requests, approvals and extensions."""

from collections import defaultdict
from dataclasses import dataclass
from uuid import UUID

from fastapi import HTTPException

from .db import Scope
from .resource_policy import MAX_UNITS, Conditions


@dataclass(frozen=True)
class Period:
    begin: int
    end: int
    units: int


def occupied(
    ctx: Scope,
    site: UUID,
    assets: list[dict],
    low: int,
    high: int,
    now: int,
    exclude: UUID | None = None,
    *,
    member: UUID | None = None,
) -> dict[UUID, list[Period]]:
    by_id = {r["id"]: r for r in assets}
    result = {key: [] for key in by_id}
    if not by_id:
        return result
    rooms = [key for key, item in by_id.items() if item["kind"] == "room"]
    if rooms and ctx.contract.has("facility_visit"):
        for block in ctx.conn.execute(
            """SELECT resource_id,starts,ends FROM center_blocks
                WHERE org_id=%s AND site_id=%s AND resource_id=ANY(%s) AND starts<%s AND ends>%s""",
            (ctx.org, site, rooms, high, low),
        ):
            ref = block["resource_id"]
            result[ref].append(Period(block["starts"], block["ends"], MAX_UNITS))
    items = [key for key, asset in by_id.items() if asset["kind"] == "item"]
    if items:
        # A damaged/lost unit stays unavailable across future bookings and extensions.
        # Each normal return or repair has its own cleaning interval.
        for hold in ctx.conn.execute(
            """SELECT resource_id,linked_id,damaged+missing AS held,linked_damaged+linked_missing AS extra
               FROM applications WHERE org_id=%s AND site_id=%s
                AND damaged+missing+linked_damaged+linked_missing>0
                AND (resource_id=ANY(%s) OR linked_id=ANY(%s))""",
            (ctx.org, site, items, items),
        ):
            for ref, count in (
                (hold["resource_id"], hold["held"]),
                (hold["linked_id"], hold["extra"]),
            ):
                if count and ref in result:
                    result[ref].append(Period(low, high, count))
        for row in ctx.conn.execute(
            """SELECT resource_id,changed_at,ready_at,
                CASE WHEN operation='restore' THEN damaged+missing ELSE normal END AS units
               FROM rental_movements WHERE org_id=%s AND site_id=%s AND resource_id=ANY(%s)
                AND ready_at>changed_at AND ready_at>%s AND changed_at<%s""",
            (ctx.org, site, items, low, high),
        ):
            if row["units"]:
                result[row["resource_id"]].append(
                    Period(row["changed_at"], row["ready_at"], row["units"])
                )
    # The configured setup/cleanup periods are at most 24 h. Fetch one extra
    # day on either side. Unreturned overdue units block all later requests.
    rows = ctx.conn.execute(
        """SELECT resource_id,linked_id,quantity,settled,linked_settled,starts,ends,state,started_at,finished_at,conditions,rental,
            member_user=%s::uuid AS own_booking
            FROM applications WHERE org_id=%s AND site_id=%s
            AND (resource_id=ANY(%s) OR linked_id=ANY(%s))
            AND id IS DISTINCT FROM %s::uuid AND starts<%s
            AND (
               (state IN ('pending','approved') AND ends>%s
                AND coalesce(deadline,pickup_until,ends)>%s
                AND (state='approved' OR conditions->>'hold_pending'='true'))
               OR (state='in_use' AND (ends>%s OR ends<=%s))
               OR (state='completed' AND finished_at>%s AND conditions IS NOT NULL)
               OR (state='canceled' AND kind='room' AND ends>%s AND
                   ((conditions->>'reopen_at')::bigint>%s OR
                     (member_user=%s::uuid AND (conditions->>'rebook_at')::bigint>%s)))
            )""",
        (
            member,
            ctx.org,
            site,
            list(by_id),
            list(by_id),
            exclude,
            high + 86400,
            low - 86400,
            now,
            low - 86400,
            now,
            low - 86400,
            low - 86400,
            now,
            member,
            now,
        ),
    ).fetchall()
    for row in rows:
        policy = row["conditions"] or {}
        for ref in (row["resource_id"], row["linked_id"]):
            if ref not in by_id:
                continue
            linked = ref == row["linked_id"]
            config = policy.get("linked", {}) if linked else policy
            end = row["ends"]
            if row["state"] == "in_use" and end <= now and not policy.get("center"):
                end = high
            if row["state"] == "completed":
                end = row["finished_at"]
            end += config.get("after", 0) * 60
            start = row["starts"] - config.get("before", 0) * 60
            if policy.get("center") and row["started_at"]:
                start = min(start, row["started_at"])
            if start >= high or end <= low:
                continue
            units = (
                row["rental"]["linked_count"] - row["linked_settled"]
                if linked
                else row["quantity"] - row["settled"]
            )
            if not units:
                continue
            prevent_rebooking = (
                row["state"] == "canceled"
                and row["own_booking"]
                and config.get("rebook_at", 0) > now
            )
            if prevent_rebooking or (
                by_id[ref]["kind"] == "room" and not config.get("shared", False)
            ):
                # An existing exclusive booking remains exclusive after a policy
                # change, even if the room capacity becomes advisory or increases.
                units = MAX_UNITS
            result[ref].append(Period(start, end, units))
    return result


def peak(periods: list[Period], start: int, end: int) -> int:
    ticks: dict[int, int] = defaultdict(int)
    for p in periods:
        if p.end <= start or p.begin >= end:
            continue
        ticks[max(start, p.begin)] += p.units
        ticks[min(end, p.end)] -= p.units
    total = maximum = 0
    for tick in sorted(ticks):
        total += ticks[tick]
        maximum = max(maximum, total)
    return maximum


def blocked(
    periods: list[Period], asset: dict, count: int, controls: Conditions
) -> list[tuple[int, int]]:
    # Sweep once per schedule. Widen only intervals where the requested quantity
    # would exceed capacity, so adjacent independent loans still share stock.
    allowed = controls.ceiling(asset["units"]) - count
    if asset["kind"] == "room" and not controls.shared:
        allowed = 0
    ticks: dict[int, int] = defaultdict(int)
    for p in periods:
        ticks[p.begin] += p.units
        ticks[p.end] -= p.units
    total = 0
    first = None
    result = []
    for tick in sorted(ticks):
        total += ticks[tick]
        if total > allowed and first is None:
            first = tick
        if total <= allowed and first is not None:
            result.append((first - controls.after * 60, tick + controls.before * 60))
            first = None
    return result


def check_capacity(
    ctx: Scope,
    site: UUID,
    resource: dict,
    kind: str,
    count: int,
    start: int,
    end: int,
    now: int,
    exclude: UUID | None = None,
    *,
    controls: Conditions | None = None,
    member: UUID | None = None,
):
    if (
        resource["archived"]
        or (not resource["enabled"] and exclude is None)
        or resource["kind"] != kind
    ):
        raise HTTPException(409, "신청 가능한 대상을 다시 선택해 주세요")
    rules = controls or Conditions()
    if kind != "room" and rules.capacity_mode != "strict":
        raise HTTPException(409, "보유 수량에 맞게 대여 설정을 확인해 주세요.")
    if count > resource["units"] and rules.capacity_mode == "strict":
        raise HTTPException(409, "수용 인원 또는 보유 수량을 초과합니다")
    rules.check_quantity(count, resource["units"])
    low, high = start - rules.before * 60, end + rules.after * 60
    periods = occupied(ctx, site, [resource], low, high, now, exclude, member=member)[
        resource["id"]
    ]
    busy = peak(periods, low, high)
    remaining = max(0, rules.ceiling(resource["units"]) - busy)
    if kind == "room":
        if busy and not rules.shared:
            raise HTTPException(409, "이미 대관이 확정된 시간입니다. 다른 시간을 선택해 주세요.")
        if count > remaining:
            raise HTTPException(409, f"해당 시간에는 최대 {remaining}명까지 이용할 수 있습니다.")
    elif count > remaining:
        raise HTTPException(409, f"해당 기간에는 최대 {remaining}개까지 대여할 수 있습니다.")
    return busy + count
