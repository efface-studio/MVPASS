"""Kiosk catalogue, slot picker and application forms use the same policies as the web."""

import hashlib
import re
from datetime import date, datetime, timedelta
from uuid import UUID

from fastapi import HTTPException

from . import (
    applications,
    booking_rules,
    desk_calendar,
    desk_party,
    event_queue,
    forms,
    rentals,
    resource_plan,
    resource_policy,
)
from .desk_ui import Session, field, finished, number, page, ticket_digest, when
from .resource_policy import KST, Conditions
from .schema import FormAnswers
from .security import canonical, epoch

NAMES = {"room": "장소 대관", "visitor": "행사 신청", "item": "물품 대여"}
STATES = {
    "waiting": "순번 대기",
    "pending": "승인 대기",
    "approved": "신청 확정",
    "in_use": "이용 중",
    "completed": "이용 완료",
    "expired": "기한 만료",
    "canceled": "신청 취소",
    "declined": "신청 반려",
}
PAGE = 8


def stamp(value: int):
    return datetime.fromtimestamp(value, KST).strftime("%H:%M")


def fee(quote: dict | None):
    if not quote:
        return ""
    return f"예상 요금 {quote['amount']:,}원 · 보증금 {quote['deposit']:,}원 (현장 정산)"


def receipt(row: dict):
    lines = [
        row["resource_name"] or row["event_name"],
        f"{when(row['starts'])} ~ {when(row['ends'])}",
    ]
    if row["kind"] != "visitor":
        lines.append(f"{'이용 인원' if row['kind'] == 'room' else '수량'} {row['quantity']}")
    if progress := row.get("returns"):
        for key, part in progress.items():
            name = "주 물품" if key == "main" else "연계 물품"
            lines.append(f"{name} · 미반납 {part['remaining']}개 · 정상 반납 {part['normal']}개")
            if part["damaged"] or part["missing"]:
                lines.append(f"점검 {part['damaged']}개 · 분실 {part['missing']}개")
    if row.get("decision"):
        lines.append(row["decision"])
    if row.get("position"):
        lines.append(f"현재 대기 {row['position']}번 · 자리가 나면 순서대로 확정됩니다.")
    if row.get("rental"):
        rent = row["rental"]
        lines.append(f"수령 {rent['pickup']} · 반납 {rent['return_place']}")
        if rent.get("linked_name"):
            lines.append(f"함께 대여 · {rent['linked_name']} {rent['linked_count']}개")
    deadline = row.get("deadline") or row.get("pickup_until")
    if deadline and row["state"] in ("approved", "pending"):
        lines.append(
            f"{'승인' if row['state'] == 'pending' else '이용 시작'} 기한 {when(deadline)}"
        )
    lines.extend([fee(row.get("quote")), row.get("instructions")])
    return "\n".join(filter(None, lines))


def catalog(s: Session, kind: str, after: str | None = None):
    t = s.t
    t.contract.require(kind)
    actions = []
    if kind == "visitor":
        rows = forms.events(t, t.site, after=UUID(after) if after else None, limit=PAGE + 1)
        for row in rows[:PAGE]:
            available = row["units"] - row["registered"]
            label = f"{when(row['starts'])} · {row['location']}"
            if available <= 0 and row["waiting"] >= row["wait_limit"]:
                continue
            actions.append(
                {
                    **s.action(row["name"], "form", label, kind=kind, ref=row["id"]),
                    "photo": row["photo"],
                    "location": row["location"],
                    "starts": row["starts"],
                    "ends": row["ends"],
                    "availability": (
                        f"대기 {row['waiting']}명"
                        if available <= 0 or row["waiting"]
                        else f"잔여 {available}명"
                    ),
                }
            )
            if not s.member and row["group_checkin"] and available > 0 and row["starts"] <= epoch():
                actions.append(
                    s.action(
                        row["name"] + " · 인원 접수",
                        "party",
                        "개인정보 없이 현장 참석 집계",
                        event=row["id"],
                    )
                )
    else:
        rows = t.conn.execute(
            """SELECT id,name,units,kind,photo FROM resources WHERE org_id=%s AND site_id=%s AND kind=%s AND enabled AND NOT archived
               AND (%s::uuid IS NULL OR id>%s) ORDER BY id LIMIT %s""",
            (t.org, t.site, kind, after, after, PAGE + 1),
        ).fetchall()
        rentals.describe(t, t.site, rows)
        booking_rules.describe(t, t.site, rows)
        for row in rows[:PAGE]:
            if row.get("rental_closed"):
                continue
            rules = row.get("conditions") or {}
            loan = row.get("rental") or {}
            if (
                "kiosk" not in rules.get("channels", ["kiosk"])
                or (
                    not s.member
                    and (loan.get("members_only") or rules.get("audience") == "members")
                )
                or (s.member and rules.get("audience") == "guests")
            ):
                continue
            if kind == "item":
                detail = (
                    f"지금 대여 가능 {loan['available']}개"
                    if loan.get("mode") == "instant"
                    else f"보유 {row['units']}개 · 시간 선택"
                )
                if loan.get("mode") == "instant" and not loan["available"]:
                    continue
            else:
                mode = "권장" if rules.get("capacity_mode") == "advisory" else "정원"
                detail = f"{mode} {row['units']}명"
                if t.contract.has("frontdesk") and (row.get("booking") or {}).get("walk_in"):
                    detail += " · 현장 즉시 이용"
            actions.append(
                {
                    **s.action(row["name"], "prepare", kind=kind, ref=row["id"]),
                    "photo": row["photo"],
                    "availability": detail,
                }
            )
    if len(rows) > PAGE:
        actions.append(s.action("다음 목록", "list", kind=kind, after=rows[PAGE - 1]["id"]))
    questions = {"room": "이용할 장소를", "visitor": "참여할 행사를", "item": "빌릴 물품을"}
    empty = {"room": "장소가", "visitor": "행사가", "item": "물품이"}
    detail = (
        f"{questions[kind]} 선택해 주세요."
        if actions
        else f"현재 신청할 수 있는 {empty[kind]} 없습니다."
    )
    return {**page(NAMES[kind], actions, detail), "stage": "catalog", "kind": kind}


def asset(s: Session, kind: str, ref: str):
    t = s.t
    t.contract.require(kind)
    key = UUID(ref)
    if kind == "room":
        row = booking_rules.room(t, t.site, key, enabled=True)
        calendar = booking_rules.effective(t, t.site, key)
        loan, revision = None, 0
    else:
        row = rentals.item(t, t.site, key, enabled=True)
        loan, revision = rentals.effective(t, t.site, key)
        calendar = loan.calendar if loan and loan.mode == "scheduled" else None
    rule = loan or calendar
    conditions = rule.conditions if rule else Conditions()
    conditions.check_entry("kiosk", bool(s.member), bool(loan and loan.members_only))
    return row, conditions, calendar, loan, revision


def prepare(s: Session, kind: str, ref: str):
    t = s.t
    row, c, calendar, loan, _ = asset(s, kind, ref)
    max_count = c.request_limit(row["units"])
    roster = calendar.roster if kind == "room" and calendar else None
    if roster:
        roster.require_available(s.t)
        max_count = min(max_count, roster.maximum + 1)
    if loan:
        max_count = min(max_count, loan.max_quantity)
    if max_count < c.minimum:
        raise HTTPException(409, "신청할 수 있는 수량이 부족합니다.")
    limit_text = f"최대 {max_count}"
    if c.capacity_mode == "advisory":
        limit_text = f"권장 {row['units']}명"
        if c.capacity_ceiling or c.maximum or roster:
            limit_text += f" · 최대 {max_count}명"
        if c.review_excess:
            limit_text += " · 권장 초과 시 승인 필요"
    fields = [
        field(
            "quantity",
            "이용 인원" if kind == "room" else "대여 수량",
            "number",
            initial=str(c.minimum),
            hint=f"최소 {c.minimum} · {limit_text} · {c.step}단위",
        )
    ]
    fields[0].update(minimum=c.minimum, maximum=max_count, increment=c.step)
    details = [c.instructions]
    if roster:
        details.append(
            "이용 인원에 신청자 한 명을 포함해 주세요. 동반자 정보는 시간 선택 후 입력합니다."
        )
        if roster.mode != "simple":
            details.append("동반 회원은 회원 웹에서 이 공간의 참여 번호를 준비해 주세요.")
    if c.reopen_delay:
        details.append(f"취소한 자리는 {c.reopen_delay}분 후에 다시 열립니다.")
    if s.member and c.rebook_delay:
        details.append(
            f"직접 취소하면 같은 시간대에 {c.rebook_delay}분 후부터 다시 신청할 수 있습니다."
        )
    actions = []
    args = {"kind": kind, "ref": ref}
    if loan:
        details.append(f"수령 {loan.pickup} · 반납 {loan.return_place}")
        if loan.linked_ids:
            linked = t.conn.execute(
                """SELECT id,name FROM resources WHERE org_id=%s AND site_id=%s AND kind='item' AND enabled
                   AND NOT archived AND id=ANY(%s) ORDER BY name,id""",
                (t.org, t.site, loan.linked_ids),
            ).fetchall()
            if not linked and loan.link_required:
                raise HTTPException(409, "필수 연계 물품을 현재 사용할 수 없습니다.")
            if linked:
                args["options"] = [r["id"] for r in linked]
                fields.append(
                    field(
                        "linked",
                        "연계 물품",
                        "select",
                        required=loan.link_required,
                        options=[f"{i + 1}. {r['name']}" for i, r in enumerate(linked)],
                        hint="필수 연계 물품을 선택하세요."
                        if loan.link_required
                        else "선택하지 않으면 이 물품만 대여합니다.",
                    )
                )
    if calendar:
        fields.extend(
            [
                field(
                    "minutes",
                    "이용 시간 (분)",
                    "number",
                    initial=str(calendar.minimum_minutes),
                    hint=f"{calendar.minimum_minutes}~{calendar.maximum}분 · {calendar.interval}분 단위",
                ),
                field(
                    "day",
                    "예약 날짜",
                    "date",
                    required=False,
                    hint="YYYY-MM-DD · 비워두면 가장 빠른 날짜를 찾습니다.",
                ),
            ]
        )
        if kind == "room" and t.contract.has("frontdesk") and calendar.walk_in:
            if calendar.walk_end in ("duration", "choice"):
                actions.append(
                    s.action(
                        "지금 바로 이용",
                        "choose",
                        "지금부터 입력한 시간만큼 이용",
                        submit=True,
                        walk=True,
                        **args,
                    )
                )
            if calendar.walk_end in ("boundary", "choice"):
                actions.append(
                    s.action(
                        "시간표에 맞춰 이용" if calendar.walk_end == "choice" else "지금 바로 이용",
                        "choose",
                        "현재 이용 중인 시간대의 남은 시간부터 계산합니다.",
                        submit=True,
                        walk=True,
                        boundary=True,
                        **args,
                    )
                )
                details.append(
                    f"시간표는 {calendar.start_step}분 간격입니다. 직전 시작 시각부터 이용 시간을 계산합니다."
                )
            if calendar.walk_minimum:
                details.append(f"현장 이용은 최소 {calendar.walk_minimum}분 이상 가능합니다.")
        actions.append(s.action("가능 시간 찾기", "choose", submit=True, **args))
    elif loan:
        details.append(f"수령 후 {loan.duration_minutes}분 이용")
        actions.append(s.action("신청서 작성", "choose", submit=True, **args))
    else:
        today = datetime.fromtimestamp(epoch() + 600, KST)
        fields.extend(
            [
                field(
                    "day", "예약 날짜", "date", initial=today.date().isoformat(), hint="YYYY-MM-DD"
                ),
                field(
                    "time",
                    "시작 시각",
                    "time",
                    initial=today.strftime("%H:%M"),
                    hint="24시간 기준 HH:MM",
                ),
                field("minutes", "이용 시간 (분)", "number", initial="60"),
            ]
        )
        actions.append(s.action("신청서 작성", "choose", submit=True, **args))
    if calendar:
        minutes = next(f for f in fields if f["key"] == "minutes")
        minutes.update(
            minimum=calendar.minimum_minutes, maximum=calendar.maximum, increment=calendar.interval
        )
    elif not loan:
        fields[-1].update(minimum=1, maximum=43200, increment=1)
    result = {
        **page(row["name"], actions, "\n".join(filter(None, details)), fields),
        "stage": "schedule",
        "kind": kind,
        "photo": row["photo"],
    }
    if calendar or not loan:
        # Older terminals still receive the previous date/time fields and commands.
        result["picker"] = s.action("날짜와 시간 선택", "choose", picker=True, **args)["command"]
    return result


def read_date(value: str):
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise HTTPException(422, "날짜를 YYYY-MM-DD 형식으로 입력해 주세요.")
    return date.fromisoformat(value)


def choose(
    s: Session,
    kind: str,
    ref: str,
    options: list[str] | None = None,
    walk=False,
    picker=False,
    boundary=False,
):
    values = s.values
    row, c, calendar, loan, _ = asset(s, kind, ref)
    qty = number(values.get("quantity", ""), "인원 또는 수량")
    c.check_quantity(qty, row["units"])
    if kind == "room" and calendar and calendar.roster and qty > calendar.roster.maximum + 1:
        raise HTTPException(422, f"동반자는 최대 {calendar.roster.maximum}명입니다.")
    if loan and qty > loan.max_quantity:
        raise HTTPException(422, "1회 대여 수량을 확인해 주세요.")
    linked = None
    if options and values.get("linked"):
        linked = options[number(values["linked"].split(".")[0], "연계 물품", 1, len(options)) - 1]
    args = {"kind": kind, "ref": ref, "quantity": qty, "linked": linked}
    if loan and not calendar:
        return form(s, **args)
    minutes = number(
        values.get("minutes", ""), "이용 시간", 1, calendar.maximum if calendar else 43200
    )
    if calendar and (minutes < calendar.minimum_minutes or minutes % calendar.interval):
        raise HTTPException(422, "최소 이용 시간과 시간 단위를 확인해 주세요.")
    if picker:
        return calendar_page(s, **args, minutes=minutes)
    day = read_date(values["day"]) if values.get("day") else None
    if walk:
        s.t.contract.require("frontdesk")
        if (
            not calendar
            or kind != "room"
            or not calendar.walk_in
            or (day and day != datetime.fromtimestamp(epoch(), KST).date())
        ):
            raise HTTPException(422, "현장 즉시 이용은 오늘만 가능합니다. 예약 날짜를 비워 두세요.")
        return form(s, **args, walk=True, minutes=minutes, boundary=boundary)
    if calendar:
        return slots(s, **args, minutes=minutes, day=day)
    if not day or not re.fullmatch(r"[0-9]{2}:[0-9]{2}", values.get("time", "")):
        raise HTTPException(422, "시작 날짜와 시간을 확인해 주세요.")
    starts = int(
        datetime.strptime(f"{day} {values['time']}", "%Y-%m-%d %H:%M")
        .replace(tzinfo=KST)
        .timestamp()
    )
    return form(s, **args, starts=starts, minutes=minutes)


def calendar_page(
    s: Session,
    kind: str,
    ref: str,
    quantity: int,
    linked: str | None,
    minutes: int,
    month: str | None = None,
    selecting=False,
):
    row, c, calendar, loan, _ = asset(s, kind, ref)
    c.check_quantity(quantity, row["units"])
    if kind == "room" and calendar and calendar.roster and quantity > calendar.roster.maximum + 1:
        raise HTTPException(422, f"동반자는 최대 {calendar.roster.maximum}명입니다.")
    if (loan and not calendar) or (
        calendar and not calendar.minimum_minutes <= minutes <= calendar.maximum
    ):
        raise HTTPException(409, "이용 조건이 바뀌었습니다. 날짜를 다시 선택해 주세요.")
    args = dict(kind=kind, ref=ref, quantity=quantity, linked=linked, minutes=minutes)
    result = desk_calendar.month_view(
        s,
        row=row,
        controls=c,
        calendar=calendar,
        request=args,
        now=epoch(),
        month=month,
        selecting=selecting,
    )
    if selecting:
        return form(s, **args, starts=result)
    return result


def slots(
    s: Session,
    kind: str,
    ref: str,
    quantity: int,
    linked: str | None,
    minutes: int,
    day: date | str | None = None,
    after: int = 0,
    from_day: str | None = None,
):
    t = s.t
    result = booking_rules.schedule(
        t,
        t.site,
        booking_rules.Schedule(
            kind=kind,
            resource_id=ref,
            day=day,
            quantity=quantity,
            linked_id=linked,
            minutes=minutes,
            from_day=from_day,
        ),
        source="kiosk",
        member=s.member,
    )
    picks = [
        start for start, end in result["slots"] if start > after and end - start >= minutes * 60
    ]
    args = {"kind": kind, "ref": ref, "quantity": quantity, "linked": linked, "minutes": minutes}
    actions = [
        s.action(f"{stamp(start)} ~ {stamp(start + minutes * 60)}", "form", starts=start, **args)
        for start in picks[:PAGE]
    ]
    if len(picks) > PAGE:
        actions.append(
            s.action("다음 시간", "slots", **args, day=result["day"], after=picks[PAGE - 1])
        )
    if result["slots"] or day:
        following = date.fromisoformat(result["day"]) + timedelta(days=1)
        if following <= datetime.now(KST).date() + timedelta(days=t.contract.advance_days):
            actions.append(s.action("다음 가능한 날짜", "slots", **args, from_day=following))
    actions.append(s.action("날짜·수량 다시 선택", "prepare", kind=kind, ref=ref))
    return {
        **page(
            result["day"] + " · 시간 선택",
            actions,
            result["reason"] or f"한국 시간 · {minutes}분 이용",
        ),
        "stage": "slots",
        "kind": kind,
    }


def questions(s: Session, form: dict):
    fields = []
    for key, label, kind in (("name", "신청자 이름", "text"), ("phone", "연락처", "phone")):
        rule = form.get(key + "_rule", "required")
        if rule != "hidden":
            fields.append(
                field(
                    key,
                    label,
                    kind,
                    required=rule == "required",
                    initial=s.account["name"] if s.account and key == "name" else "",
                    hint="숫자만 입력해 주세요." if key == "phone" else "",
                )
            )
    for q in form["fields"]:
        fields.append(
            field(
                q["key"],
                q["label"],
                q["kind"],
                required=q["required"],
                options=q["options"],
                hint=q["hint"],
            )
        )
    return fields


def next_guest(s: Session, **kwargs):
    result, args = desk_party.save(s, **kwargs)
    if args:
        return form(s, **args)
    return result


def form(
    s: Session,
    kind: str,
    ref: str,
    quantity=1,
    linked: str | None = None,
    starts=0,
    minutes=0,
    walk=False,
    boundary=False,
    draft: dict | None = None,
):
    t = s.t
    t.contract.require(kind)
    args = {
        "kind": kind,
        "ref": ref,
        "quantity": quantity,
        "linked": linked,
        "starts": starts,
        "minutes": minutes,
        "walk": walk,
    }
    details = []
    agreements = []
    if kind == "visitor":
        event = forms.event_for_update(t, t.site, UUID(ref))
        if not event["enabled"] or event["ends"] <= epoch():
            raise HTTPException(409, "행사가 마감되었습니다.")
        definition = forms.published(event)
        if not t.contract.has("forms"):
            definition.update(fields=[], instructions="")
        title = event["name"]
        args.update(starts=event["starts"], ends=event["ends"])
        details.extend([event["location"], when(event["starts"]) + " ~ " + when(event["ends"])])
        totals = event_queue.counts(t, t.site, event["id"])
        if totals["occupied"] >= event["units"] or totals["waiting"]:
            if not t.contract.has("frontdesk") or totals["waiting"] >= event["wait_limit"]:
                raise HTTPException(409, "행사 접수가 마감되었습니다.")
            agreements.append(
                field(
                    "wait", "빈자리가 나면 순서대로 자동 확정되는 대기 신청에 동의합니다.", "check"
                )
            )
            details.append(
                f"현재 대기 {totals['waiting']}명 · 신청 내역에서 확정 여부를 확인하세요."
            )
            args["wait"] = True
    else:
        row, rules, calendar, loan, revision = asset(s, kind, ref)
        if kind == "room" and calendar and calendar.roster and quantity > 1:
            settings = policy_digest(calendar, loan, None)
            if not draft:
                return desk_party.begin(s, calendar.roster, settings, dict(args, boundary=boundary))
            verified = desk_party.completed(s, draft, ref, quantity, settings)
            if len(verified.entries) != quantity - 1:
                raise HTTPException(409, desk_party.EXPIRED)
            details.append(f"동반자 {quantity - 1}명 입력 완료")
            agreements.append(
                field(
                    "party_confirmed",
                    "동반자에게 정보 제공을 허락받았습니다.",
                    "check",
                    hint="명단을 확인한 후 신청해 주세요.",
                )
            )
            args.update(draft=draft)
        elif draft:
            raise HTTPException(409, "대관 규칙이 바뀌었습니다. 장소를 다시 선택해 주세요.")
        title = row["name"]
        definition = forms.site_form(t, t.site, kind)
        details.append(f"{'이용 인원' if kind == 'room' else '수량'} {quantity}")
        duration = minutes * 60
        if walk:
            if kind != "room" or not calendar:
                raise HTTPException(409, "현재 이 장소는 현장에서 바로 이용할 수 없습니다.")
            now = epoch()
            until = calendar.immediate_end(
                now, duration, t.contract.advance_days, boundary=boundary
            )
            if boundary:
                # The end is a signed server-issued timestamp, never a visitor input.
                args["walk_until"] = until
                duration = until - now
                details.append(f"신청 즉시 이용 · {when(until)}까지")
            else:
                details.append(f"신청 즉시 {minutes}분 이용")
        elif starts:
            details.append(when(starts) + " ~ " + when(starts + minutes * 60))
        if loan:
            args["loan"] = revision
            details.append(f"수령 {loan.pickup} · 반납 {loan.return_place}")
            if not starts:
                minutes = loan.duration_minutes
                duration = minutes * 60
                details.append(f"수령 후 {minutes}분 이용")
        extra = None
        linked_count = 1
        if linked and loan:
            associated = rentals.item(t, t.site, UUID(linked), enabled=True)
            linked_rule, _ = rentals.effective(t, t.site, UUID(linked))
            extra = linked_rule.conditions if linked_rule else Conditions()
            extra.check_entry(
                "kiosk", bool(s.member), bool(linked_rule and linked_rule.members_only)
            )
            linked_count = quantity if loan.link_per_unit else 1
            details.append(f"함께 대여 · {associated['name']} {linked_count}개")
        for r, key in ((rules, "agreement"), (extra, "linked_agreement")):
            if not r:
                continue
            details.append(r.instructions)
            if r.token:
                details.append(r.agreement)
                args[key] = r.token
                agreements.append(
                    field(
                        key,
                        ("연계 물품 " if key == "linked_agreement" else "")
                        + "이용 조건에 동의합니다.",
                        "check",
                    )
                )
        affiliation = (
            resource_policy.member_info(t, t.site, s.member, epoch(), epoch())["affiliation"]
            if s.member
            else None
        )
        details.append(
            fee(resource_plan.price(rules, quantity, duration, affiliation, extra, linked_count))
        )
        args["policy"] = policy_digest(calendar, loan, extra)
    args["revision"] = definition["revision"]
    fields = questions(s, definition)
    details.append(definition.get("instructions"))
    fields += agreements + [
        field(
            "consent",
            "신청 처리 및 이용 확인을 위한 위 입력 정보 수집에 동의합니다.",
            "check",
            hint="신청 종료 후 최대 30일 보관합니다. 동의를 거부하면 신청할 수 없습니다.",
        )
    ]
    return {
        **page(
            title,
            [
                s.action(
                    "대기 신청" if args.get("wait") else "신청하기", "submit", submit=True, **args
                ),
                *([s.action("동반자 수정", "party_review", draft=draft)] if draft else []),
            ],
            "\n".join(filter(None, details)),
            fields,
        ),
        "stage": "apply",
        "kind": kind,
        "photo": event["photo"] if kind == "visitor" else row["photo"],
    }


def policy_digest(calendar, loan, extra):
    return hashlib.sha256(
        canonical([r.model_dump(mode="json") if r else None for r in (calendar, loan, extra)])
    ).hexdigest()


def submit(
    s: Session,
    kind: str,
    ref: str,
    quantity: int,
    linked: str | None,
    starts: int,
    minutes: int,
    walk: bool,
    revision: int,
    ends=0,
    loan=0,
    wait=False,
    agreement=None,
    linked_agreement=None,
    policy=None,
    walk_until: int | None = None,
    draft: dict | None = None,
):
    t = s.t
    values = s.values
    for key, required in (
        ("consent", True),
        ("agreement", agreement),
        ("linked_agreement", linked_agreement),
        ("wait", wait),
        ("party_confirmed", draft),
    ):
        if required and values.get(key) != "확인":
            raise HTTPException(422, "필수 동의 항목을 확인해 주세요.")
    name = values.get("name", "").strip()
    if s.account and name and name != s.account["name"]:
        raise HTTPException(422, "본인 이름으로 신청해 주세요.")
    event = kind == "visitor"
    if not event:
        _, _, calendar, current, _ = asset(s, kind, ref)
        extra = None
        if linked:
            other, _ = rentals.effective(t, t.site, UUID(linked))
            extra = other.conditions if other else Conditions()
        if policy_digest(calendar, current, extra) != policy:
            raise HTTPException(409, "이용 규칙이 바뀌었습니다. 신청을 다시 시작해 주세요.")
        if walk:
            starts = epoch()
        ends = starts + minutes * 60 if starts else 0
    answers = {key: value for key, value in values.items() if key.startswith("f_") and value}
    data = applications.Submission(
        kind=kind,
        nonce=s.nonce,
        roster=desk_party.completed(s, draft, ref, quantity, policy) if draft else None,
        resource_id=None if event else ref,
        event_id=ref if event else None,
        wait=wait,
        contact=applications.Contact(name=name, phone=re.sub("[- ]", "", values.get("phone", ""))),
        form=FormAnswers(revision=revision, answers=answers),
        starts=starts,
        ends=ends,
        quantity=quantity,
        rental=rentals.Loan(revision=loan, linked_id=linked) if loan else None,
        agreement=agreement,
        linked_agreement=linked_agreement,
        consent=applications.VERSION,
    )
    row = applications.submit(
        t, t.site, data, "kiosk", member=s.member, walk_in=walk, walk_until=walk_until
    )
    if draft:
        desk_party.clear(s)
    ticket = ""
    if not s.member:
        ticket = s.ticket("2")
        t.conn.execute(
            """UPDATE applications SET ticket_digest=%s WHERE org_id=%s AND site_id=%s AND id=%s""",
            (ticket_digest(t, ticket), t.org, t.site, row["id"]),
        )
    return finished(STATES[row["state"]], receipt(row), ticket)
