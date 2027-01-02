"""Availability for a single Korean-local month, scoped to a signed kiosk action."""

from calendar import monthrange
from datetime import date, datetime, timedelta

from fastapi import HTTPException

from . import booking_rules, resource_policy
from .desk_ui import Session, number, page
from .resource_policy import KST
from .timetable import midnight


def member_filter(s, assets, total, first, following, now):
    if not s.member:
        return lambda start, end: True
    t = s.t
    member = resource_policy.member_info(t, t.site, s.member, now, now)
    limits = []
    until = None
    for asset, controls, count in assets:
        if controls.groups and member["affiliation"] not in controls.groups:
            raise HTTPException(409, "이용 가능한 회원 소속을 확인해 주세요.")
        if controls.require_valid_until_end:
            until = member["ends"]
        if not controls.quota.enabled:
            continue
        # Include both partial weeks across the month boundary. Fetch once per asset.
        history = resource_policy.quota_history(
            t,
            t.site,
            s.member,
            controls.quota,
            datetime.fromtimestamp(midnight(first) - 6 * 86400, KST),
            datetime.fromtimestamp(midnight(following) + 6 * 86400, KST),
            now,
        )
        limits.append((asset, controls.quota, count, history))

    def eligible(start, end):
        if until is not None and end > until:
            return False
        for asset, policy, count, history in limits:
            try:
                resource_policy.check_quota(
                    t,
                    t.site,
                    asset,
                    s.member,
                    policy,
                    count,
                    start,
                    end,
                    now,
                    combined_units=total,
                    history=history,
                )
            except HTTPException as exc:
                if exc.status_code != 409:
                    raise
                return False
        return True

    return eligible


def month_view(
    s: Session, *, row, controls, calendar, request, now: int, month: str | None, selecting: bool
):
    """The day mask is a display hint. All choices are checked again on the server."""
    t = s.t
    site = t.site
    today = datetime.fromtimestamp(now, KST).date()
    first = date.fromisoformat(month) if month else today.replace(day=1)
    size = monthrange(first.year, first.month)[1]
    following = first + timedelta(days=size)
    minutes = request["minutes"]
    qty = request["quantity"]
    cap = t.contract.advance_days
    linked = extra = None
    linked_count = 0
    query = booking_rules.Schedule(
        kind=request["kind"],
        resource_id=request["ref"],
        quantity=qty,
        linked_id=request["linked"],
        minutes=minutes if calendar else 0,
    )
    if calendar:
        row, calendar, controls, linked, extra, linked_count = booking_rules.scheduled_resources(
            t, site, query, source="kiosk", verified=bool(s.member)
        )
        if extra and not extra.calendar.minimum_minutes <= minutes <= extra.calendar.maximum:
            raise HTTPException(422, "연계 물품의 이용 시간을 확인해 주세요.")
    elif request["linked"]:
        raise HTTPException(409, "대여 조건이 바뀌었습니다. 물품을 다시 선택해 주세요.")
    advance = min(cap, calendar.advance_days) if calendar else cap
    if extra:
        advance = min(advance, extra.calendar.advance_days)
    last = today + timedelta(days=advance)
    if following <= today or first > last:
        raise HTTPException(409, "예약 기간이 바뀌었습니다. 날짜를 다시 선택해 주세요.")
    assets = [(row, controls, qty)]
    if linked:
        assets.append(
            (linked, extra.conditions if extra else resource_policy.Conditions(), linked_count)
        )
    eligible = member_filter(
        s, assets, qty + (linked_count if linked else 0), first, following, now
    )
    busy = booking_rules.reservations(
        t,
        site,
        query,
        row,
        controls,
        midnight(first) - 86400,
        midnight(following) + minutes * 60 + 86400,
        now,
        linked=linked,
        extra=extra,
        linked_count=linked_count,
        member=s.member,
    )
    interval = calendar.start_step if calendar else 10
    length = minutes * 60
    offsets = [0] * size
    slots = [""] * size
    selection = number(s.values.get("day", ""), "예약 날짜", 1, size) if selecting else None
    for i in range(size):
        day = first + timedelta(days=i)
        if day < today or day > last or (selection and day.day != selection):
            continue
        base = midnight(day)
        bounds = [(a, b) for a, b in busy if a < base + 86400 + length and b > base]
        if calendar:
            hours, _ = calendar.hours(day)
            if not hours:
                continue
            picks, _, _ = booking_rules.daily_times(calendar, day, now, cap, bounds, query, extra)
            available = {start for start, end in picks if end - start >= length}
            begin, end = hours.start, hours.end
        else:
            begin, end = 0, 1440
            available = {
                start
                for start in range(base, base + 86400, interval * 60)
                if now <= start <= now + cap * 86400
                and not any(start < b and start + length > a for a, b in bounds)
            }
        offsets[i] = begin
        slots[i] = "".join(
            "1" if start in available and eligible(start, start + length) else "0"
            for start in range(base + begin * 60, base + end * 60, interval * 60)
        )

    if selection:
        chosen = number(s.values.get("minute", ""), "시작 시각", 0, 1439)
        index, remainder = divmod(chosen - offsets[selection - 1], interval)
        mask = slots[selection - 1]
        if remainder or not 0 <= index < len(mask) or mask[index] != "1":
            raise HTTPException(409, "신청할 수 없는 시간입니다. 다른 날짜나 시각을 선택해 주세요.")
        return midnight(first.replace(day=selection)) + chosen * 60

    def command(target, confirm=False):
        return s.action(
            "시각 선택", "calendar", month=target.isoformat(), selecting=confirm, **request
        )["command"]

    prev = (first - timedelta(days=1)).replace(day=1)
    return {
        **page(row["name"], [], "예약 날짜와 시작 시각을 선택해 주세요."),
        "stage": "slots",
        "kind": request["kind"],
        "calendar": {
            "year": first.year,
            "month": first.month,
            "weekday": (first.weekday() + 1) % 7,
            "today": today.day if first <= today < following else 0,
            "quantity": qty,
            "minutes": minutes,
            "interval": interval,
            "offsets": offsets,
            "slots": slots,
            "previous": command(prev) if first > today else "",
            "next": command(following) if following <= last else "",
            "refresh": command(first),
            "confirm": command(first, True),
        },
    }
