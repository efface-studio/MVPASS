"""Transactional room check-in. A reservation alone never makes a visit."""

from dataclasses import dataclass
from datetime import date, datetime
from uuid import UUID, uuid4

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from . import applications, booking_rules, center_intervals, center_members, occupancy
from . import center_spaces as spaces
from .db import Scope, needed
from .device import Terminal
from .resource_policy import KST
from .security import canonical, epoch
from .timetable import midnight


@dataclass
class Choice:
    mode: str
    label: str
    ref: UUID | None = None
    until: int | None = None
    ends: tuple[int, ...] = ()


def hm(value: int):
    return datetime.fromtimestamp(value, KST).strftime("%H:%M")


def live(ctx: Scope, site: UUID, ref: UUID, now: int):
    return ctx.conn.execute(
        """SELECT id,member_user,starts,ends,state,version,deadline,conditions,started_at
           FROM applications WHERE org_id=%s AND site_id=%s AND resource_id=%s AND kind='room'
           AND ends>%s AND ((state='approved' AND coalesce(deadline,ends)>%s) OR state='in_use')
           ORDER BY starts,id""",
        (ctx.org, site, ref, now, now),
    ).fetchall()


def location(
    ctx: Scope,
    site: UUID,
    asset: dict,
    user: dict,
    now: int,
    units: center_intervals.Units | None = None,
) -> Choice:
    ctx.contract.require("facility_visit", "room", "onsite")
    if asset["kind"] != "room" or asset["archived"]:
        raise HTTPException(409, "이용할 수 없는 공간입니다.")
    ref = asset["id"]
    schedule = live(ctx, site, ref, now)
    for row in schedule:
        if row["state"] == "in_use":
            if (row["conditions"] or {}).get("center") and row["member_user"] == user["user_id"]:
                return Choice("finish", "이용 중 · 종료하기", row["id"], row["ends"])
            return Choice("closed", f"이용 중 · {hm(row['ends'])}까지")
    if not asset["enabled"]:
        return Choice("closed", "이용 중지")
    day = center_members.today(now)
    policy = ctx.contract.operations
    rules = booking_rules.center_rules(ctx, site, asset, units)
    # A saved reservation keeps its original early/late window, even if the
    # operator changes the default timetable after confirmation. Minimum
    # registration time is still limited to today's actual opening when early.
    if schedule:
        first = schedule[0]
        if (
            first["starts"] <= now
            and (first["conditions"] or {}).get("center")
            and first["member_user"] == user["user_id"]
        ):
            return Choice(
                "booked",
                f"내 예약 · {hm(first['starts'])}~{hm(first['ends'])}",
                first["id"],
                first["ends"],
            )
    window, reason = rules.hours(day)
    if not window:
        return Choice("closed", reason)
    base = midnight(day)
    closing = base + window.end * 60
    if not base + window.start * 60 <= now < closing:
        return Choice("closed", "운영 시간 외")
    until = closing
    blocks = ctx.conn.execute(
        """SELECT starts,ends FROM center_blocks WHERE org_id=%s AND site_id=%s
           AND resource_id=%s AND starts<%s AND ends>%s ORDER BY starts""",
        (ctx.org, site, ref, until, now),
    ).fetchall()
    if blocks:
        if blocks[0]["starts"] <= now:
            return Choice("closed", "이용불가 일정")
        until = min(until, blocks[0]["starts"])
    if schedule:
        first = schedule[0]
        if (
            (first["conditions"] or {}).get("center")
            and first["member_user"] == user["user_id"]
            and first["starts"]
            - first["conditions"].get("early_minutes", policy.early_minutes) * 60
            <= now
            and first["ends"] <= until
        ):
            return Choice(
                "booked",
                f"내 예약 · {hm(first['starts'])}~{hm(first['ends'])}",
                first["id"],
                first["ends"],
            )
        if first["starts"] <= now:
            return Choice("closed", f"예약 대기 · {hm(first['deadline'] or first['ends'])}까지")
        until = min(until, first["starts"])
    until = min(until, now + rules.maximum * 60)
    if not ctx.contract.has("facility_walkin"):
        return Choice("closed", "예약한 회원만 이용할 수 있습니다.")
    birth = date.fromisoformat(center_members.unpack(ctx, user)["birth"])
    if not policy.walk_min <= center_members.age(birth, day) <= policy.walk_max:
        return Choice(
            "closed",
            f"빈 공간 현장 신청은 만 {policy.walk_min}~{policy.walk_max}세 회원만 가능합니다.",
        )
    remaining, free = allowance(ctx, site, ref, user["user_id"], now)
    choices = []
    unit = rules.interval * 60
    anchor = base + window.start * 60
    boundary = anchor + ((now - anchor) // unit + 1) * unit
    while boundary - unit < until:
        end = min(boundary, until)
        if charge(now, end, free, unit, anchor) <= remaining:
            choices.append(end)
        boundary += unit
    if not choices:
        return Choice("closed", "오늘의 현장 이용 한도를 모두 사용했어요.")
    return Choice(
        "walk", f"현장 이용 가능 · {hm(choices[-1])}까지", until=choices[-1], ends=tuple(choices)
    )


def charge(now: int, end: int, free: bool, unit: int, anchor: int):
    # The remainder of the current time slot can be linked to a paid
    # subsequent slot. Count in seconds so 15/30-minute bookings also apply.
    next_slot = anchor + ((now - anchor) // unit + 1) * unit
    if end <= next_slot:
        return 0 if free else unit
    return ((end - next_slot + unit - 1) // unit) * unit


def allowance(ctx: Scope, site: UUID, ref: UUID, user: UUID, now: int):
    base = midnight(center_members.today(now))
    rows = ctx.conn.execute(
        """SELECT starts,ends,conditions FROM applications
           WHERE org_id=%s AND site_id=%s AND resource_id=%s AND member_user=%s
           AND starts>=%s AND starts<%s AND (state IN ('in_use','completed') OR
           (state='approved' AND coalesce(deadline,ends)>%s))""",
        (ctx.org, site, ref, user, base, base + 86400, now),
    )
    spent = singles = 0
    for row in rows:
        info = row["conditions"] or {}
        spent += info.get("charged_seconds", row["ends"] - row["starts"])
        singles += bool(info.get("free_single"))
    return max(
        0, ctx.contract.operations.walk_hours * 3600 - spent
    ), singles < ctx.contract.operations.free_current


def expected(ctx: Scope, site: UUID, ref: UUID):
    return ctx.conn.execute(
        """SELECT p.subject,p.leader,u.name,c.number FROM center_participants p
           LEFT JOIN center_profiles c ON (p.org_id,p.site_id,p.subject)=(c.org_id,c.site_id,c.subject)
           LEFT JOIN users u ON (c.org_id,c.user_id)=(u.org_id,u.id)
           WHERE p.org_id=%s AND p.site_id=%s AND p.application_id=%s AND NOT p.actual
           ORDER BY p.leader DESC,p.subject""",
        (ctx.org, site, ref),
    ).fetchall()


def register(
    t: Terminal, resource: UUID, booking: UUID | None, until: int, subjects: list[UUID], nonce: str
):
    t.contract.require("facility_visit", "room", "onsite")
    spaces.ensure_size(t, len(subjects))
    asset = applications.resource_lock(t, t.site, resource)
    ref = uuid4()
    if booking:
        row = needed(
            t.conn.execute(
                """SELECT * FROM applications WHERE org_id=%s AND site_id=%s AND id=%s
               AND resource_id=%s AND kind='room' FOR UPDATE""",
                (t.org, t.site, booking, resource),
            ).fetchone()
        )
        if not (row["conditions"] or {}).get("center"):
            raise HTTPException(409, "센터 회원 예약을 선택해 주세요.")
        ref = booking
    now = epoch()
    roster = spaces.by_subjects(t, t.site, now, subjects)
    leader = roster[0]["user_id"]
    spaces.lock_people(t, t.site, roster)
    now = epoch()
    choice = location(t, t.site, asset, roster[0], now)
    if booking:
        valid = choice.mode == "booked" and choice.ref == booking and choice.until == until
    else:
        valid = choice.mode == "walk" and until in choice.ends
    if not valid or now >= until:
        raise HTTPException(409, "이용 가능 시간이 바뀌었습니다. 공간을 다시 확인해 주세요.")
    spaces.check_period(t, t.site, roster, now, until, now, exclude=booking)
    occupancy.check_capacity(t, t.site, asset, "room", 1, now, until, now, exclude=booking)
    if booking:
        # The supplied actual roster is independent of the reserved headcount.
        t.conn.execute(
            """UPDATE applications SET state='in_use',started_at=%s,updated_at=%s,
               version=version+1,deadline=NULL WHERE org_id=%s AND site_id=%s AND id=%s""",
            (now, now, t.org, t.site, ref),
        )
    else:
        _, free = allowance(t, t.site, resource, leader, now)
        day = center_members.today(now)
        rules = booking_rules.center_rules(t, t.site, asset)
        window, _ = rules.hours(day)
        if not window:
            raise HTTPException(409, "운영 시간이 변경됐습니다. 이용 시간을 확인해 주세요.")
        cost = charge(now, until, free, rules.interval * 60, midnight(day) + window.start * 60)
        snapshot = {
            "center": True,
            "category": spaces.category(asset),
            "walk_in": True,
            "free_single": cost == 0,
            "charged_seconds": cost,
            "verified": True,
            "allow_cancel": False,
        }
        t.conn.execute(
            """INSERT INTO applications(org_id,site_id,id,kind,resource_id,resource_name,
               starts,ends,quantity,state,source,receipt_hash,request_hash,consent_version,
               submitted_at,updated_at,intake_device_id,started_at,member_user,conditions)
               VALUES (%s,%s,%s,'room',%s,%s,%s,%s,%s,'in_use','kiosk',%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (
                t.org,
                t.site,
                ref,
                resource,
                asset["name"],
                now,
                until,
                len(roster),
                applications.receipt_hash(t, t.site, nonce),
                t.cfg.mac("center-usage", canonical([str(ref), now, until])),
                center_members.NOTICE,
                now,
                now,
                t.actor,
                now,
                leader,
                Jsonb(snapshot),
            ),
        )
    t.conn.execute(
        """INSERT INTO center_visits(org_id,site_id,application_id,resource_id,room,category,program,area,age_limits)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            t.org,
            t.site,
            ref,
            resource,
            asset["name"],
            spaces.category(asset),
            asset["center_program"] or spaces.category(asset),
            t.contract.operations.area,
            list(t.contract.operations.age_limits),
        ),
    )
    spaces.record(t, t.site, ref, roster, at=now)
    t.audit("center.arrived" if booking else "center.walk_in", ref, t.site)
    return ref


def finish(ctx: Scope, site: UUID, ref: UUID, *, subject: UUID | None = None):
    ctx.contract.require("facility_visit", "room")
    row = needed(
        ctx.conn.execute(
            """SELECT id,resource_name,starts,ends,started_at,member_user,state FROM applications
           WHERE org_id=%s AND site_id=%s AND id=%s AND kind='room'
           AND conditions->>'center'='true' FOR UPDATE""",
            (ctx.org, site, ref),
        ).fetchone()
    )
    now = epoch()
    if subject is not None:
        leader = spaces.by_subjects(ctx, site, now, [subject])[0]
        if leader["user_id"] != row["member_user"]:
            raise HTTPException(403, "대표 회원이 종료할 수 있습니다.")
    if row["state"] != "in_use" or now < row["started_at"]:
        raise HTTPException(409, "이용 중인 내역을 확인해 주세요.")
    end = min(now, row["ends"])
    ctx.conn.execute(
        """UPDATE applications SET state='completed',finished_at=%s,updated_at=%s,
           version=version+1,conditions=conditions||%s WHERE org_id=%s AND site_id=%s AND id=%s""",
        (end, now, Jsonb({"auto_finish": end < now}), ctx.org, site, ref),
    )
    ctx.audit("center.finished", ref, site)
    return {"name": row["resource_name"], "ends": end}


def close_elapsed(conn, org: UUID, now: int, site: UUID | None = None):
    return conn.execute(
        """UPDATE applications SET state='completed',finished_at=ends,updated_at=%s,
           version=version+1,conditions=conditions||'{"auto_finish":true}'::jsonb
           WHERE org_id=%s AND state='in_use' AND kind='room' AND ends<=%s
           AND conditions->>'center'='true' AND (%s::uuid IS NULL OR site_id=%s)""",
        (now, org, now, site, site),
    ).rowcount
