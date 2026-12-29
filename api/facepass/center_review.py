"""Daily facility board and review of verified check-ins. No approval queue."""

import json
import os
from datetime import date
from uuid import UUID, uuid4

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import Field

from . import applications, booking_rules, center_members, center_spaces, center_usage
from .auth import Admin, admin
from .center_admin import branch
from .db import needed
from .schema import Data, Digest, Label, Stamp
from .security import canonical, epoch
from .timetable import midnight

router = APIRouter(prefix="/v1/admin/center", tags=["시설 이용 현황"])


@router.get("/{site}/usage")
def daily(site: UUID, day: date, ctx: Admin = Depends(admin)):
    branch(ctx, site)
    if not 1970 <= day.year <= 2100:
        raise HTTPException(422, "이용일을 확인해 주세요.")
    now = epoch()
    center_usage.close_elapsed(ctx.conn, ctx.org, now, site)
    rows = ctx.conn.execute(
        """SELECT a.id,a.starts,a.ends,a.started_at,a.finished_at,a.state,a.version,
        a.event_id,a.deadline,coalesce(v.room,a.resource_name) AS room,
        coalesce(v.resource_id,a.resource_id) AS resource_id,
        coalesce(v.category,a.conditions->>'category') AS category,v.program,
        coalesce(v.voided,false) AS voided,
        coalesce((a.conditions->>'walk_in')::boolean,false) AS walk_in,
        (SELECT count(*) FROM center_participants p WHERE (p.org_id,p.site_id,p.application_id)=(a.org_id,a.site_id,a.id)
           AND p.actual) AS actual, a.quantity AS planned,
        (SELECT count(*) FROM center_corrections c WHERE (c.org_id,c.site_id,c.application_id)=(a.org_id,a.site_id,a.id)) AS corrections,
        (SELECT u.name FROM center_participants p JOIN center_profiles c
           ON (p.org_id,p.site_id,p.subject)=(c.org_id,c.site_id,c.subject)
           JOIN users u ON (c.org_id,c.user_id)=(u.org_id,u.id)
           WHERE (p.org_id,p.site_id,p.application_id)=(a.org_id,a.site_id,a.id)
           AND p.leader AND p.actual=(v.application_id IS NOT NULL)) AS leader
        FROM applications a LEFT JOIN center_visits v
        ON (a.org_id,a.site_id,a.id)=(v.org_id,v.site_id,v.application_id)
        WHERE a.org_id=%s AND a.site_id=%s AND a.kind='room' AND a.conditions->>'center'='true'
        AND coalesce(a.started_at,a.starts)>=%s AND coalesce(a.started_at,a.starts)<%s
        ORDER BY coalesce(a.started_at,a.starts),a.resource_name,a.id""",
        (ctx.org, site, midnight(day), midnight(day) + 86400),
    ).fetchall()
    for r in rows:
        r["state"] = "voided" if r["voided"] else applications.status(r, now)
        r["leader"] = center_spaces.mask(r["leader"]) if r["leader"] else None
        if r["walk_in"]:
            r["planned"] = 0
        r.pop("event_id")
    return rows


@router.post("/{site}/usage/{ref}/finish")
def end_visit(site: UUID, ref: UUID, ctx: Admin = Depends(admin)):
    branch(ctx, site)
    return center_usage.finish(ctx, site, ref)


class Retain(Data):
    key: Digest


class Correction(Data):
    version: int = Field(strict=True, ge=1)
    resource_id: UUID
    started_at: Stamp
    finished_at: Stamp
    attendees: list[Retain | center_spaces.Companion] = Field(max_length=501, repr=False)
    void: bool = Field(default=False, strict=True)
    reason: Label = Field(repr=False)


def read_visit(ctx: Admin, site: UUID, ref: UUID, *, lock=False):
    ctx.contract.require("facility_correct")
    ctx.owner()
    branch(ctx, site)
    row = needed(
        ctx.conn.execute(
            """SELECT v.resource_id,v.room,v.category,v.program,v.voided,v.area,v.age_limits,
        a.started_at,a.finished_at,a.state,a.version
        FROM applications a JOIN center_visits v
        ON (a.org_id,a.site_id,a.id)=(v.org_id,v.site_id,v.application_id)
        WHERE a.org_id=%s AND a.site_id=%s AND a.id=%s AND a.kind='room'"""
            + (" FOR UPDATE OF a,v" if lock else " FOR SHARE OF a,v"),
            (ctx.org, site, ref),
        ).fetchone()
    )
    if row["state"] != "completed":
        raise HTTPException(409, "이용 종료 후에 실적을 수정할 수 있습니다.")
    return row


def current(ctx: Admin, site: UUID, ref: UUID):
    rows = ctx.conn.execute(
        """SELECT p.subject,p.leader,p.age_band,p.gender,p.resident,u.name,c.number
        FROM center_participants p LEFT JOIN center_profiles c
          ON (p.org_id,p.site_id,p.subject)=(c.org_id,c.site_id,c.subject)
          LEFT JOIN users u ON (c.org_id,c.user_id)=(u.org_id,u.id)
          WHERE p.org_id=%s AND p.site_id=%s AND p.application_id=%s AND p.actual
          ORDER BY p.leader DESC,p.subject""",
        (ctx.org, site, ref),
    ).fetchall()
    for r in rows:
        r["key"] = ctx.cfg.mac(
            "center-retain", ctx.org.bytes + site.bytes + ref.bytes + r["subject"].bytes
        ).hex()
        r["name"] = center_spaces.mask(r["name"]) if r["name"] else "탈퇴 회원"
        r["number"] = "***" + r["number"][3:5] + "***" if r["number"] else ""
    return rows


def shown(rows: list[dict]):
    return [
        {k: r[k] for k in ("key", "name", "number", "leader", "age_band", "gender", "resident")}
        for r in rows
    ]


def audit_key(ctx: Admin, site: UUID, ref: UUID):
    return AESGCM(ctx.cfg.derive(f"center-correction/v1/{ctx.org}/{site}/{ref}"))


@router.get("/{site}/usage/{ref}")
def detail(site: UUID, ref: UUID, ctx: Admin = Depends(admin)):
    row = read_visit(ctx, site, ref)
    history = []
    key = audit_key(ctx, site, ref)
    for event in ctx.conn.execute(
        """SELECT id,changed_at,actor_id,detail_box
            FROM center_corrections WHERE org_id=%s AND site_id=%s AND application_id=%s
            ORDER BY changed_at DESC,id""",
        (ctx.org, site, ref),
    ):
        blob = event.pop("detail_box")
        notes = json.loads(key.decrypt(blob[:12], blob[12:], event["id"].bytes))
        history.append({**event, **notes})
    history.sort(key=lambda x: x["after"]["version"], reverse=True)
    ctx.audit("center.review", ref, site)
    return {**row, "attendees": shown(current(ctx, site, ref)), "history": history}


def validate_time(ctx: Admin, site: UUID, ref: UUID, data: Correction, room: dict, now: int):
    start, end = data.started_at, data.finished_at
    if start >= end or end > now or end > 4102444800:
        raise HTTPException(422, "실제 이용을 마친 시각까지 입력하세요.")
    day = center_members.today(start)
    hours, _ = booking_rules.center_rules(ctx, site, room).hours(day)
    base = midnight(day)
    if (
        not hours
        or start < base + hours.start * 60
        or end > base + hours.end * 60
        or end - start > 3600 * center_spaces.max_hours(room)
    ):
        raise HTTPException(422, "공간 운영 시간과 최대 이용시간을 확인해 주세요.")
    occupied = ctx.conn.execute(
        """SELECT 1 FROM center_visits v JOIN applications a
            ON (a.org_id,a.site_id,a.id)=(v.org_id,v.site_id,v.application_id)
            WHERE v.org_id=%(org)s AND v.site_id=%(site)s AND v.resource_id=%(room)s
            AND NOT v.voided AND v.application_id!=%(ref)s
            AND a.started_at<%(end)s AND coalesce(a.finished_at,a.ends)>%(start)s
            UNION ALL
            SELECT 1 FROM center_blocks WHERE org_id=%(org)s AND site_id=%(site)s
            AND resource_id=%(room)s AND starts<%(end)s AND ends>%(start)s
            UNION ALL
            SELECT 1 FROM applications WHERE org_id=%(org)s AND site_id=%(site)s
            AND resource_id=%(room)s AND state='approved' AND coalesce(deadline,ends)>%(now)s
            AND starts<%(end)s AND ends>%(start)s LIMIT 1""",
        {
            "org": ctx.org,
            "site": site,
            "room": data.resource_id,
            "ref": ref,
            "start": start,
            "end": end,
            "now": now,
        },
    ).fetchone()
    if occupied:
        raise HTTPException(409, "같은 시간의 이용 내역이나 이용불가 일정과 겹칩니다.")


def roster(ctx: Admin, site: UUID, data: Correction, old: list[dict], now: int):
    ids = {r["key"]: r["subject"] for r in old}
    keep = [ids.get(p.key) for p in data.attendees if isinstance(p, Retain)]
    numbers = [p.number for p in data.attendees if isinstance(p, center_spaces.Companion)]
    if not data.attendees or None in keep:
        raise HTTPException(422, "실제 이용자를 다시 선택해 주세요.")
    rows = center_spaces.people(ctx, site, now, numbers=numbers, subjects=keep)
    by_id = {r["subject"]: r for r in rows}
    by_code = {r["number"]: r for r in rows}
    picked = []
    for p in data.attendees:
        if isinstance(p, Retain):
            r = by_id.get(ids[p.key])
        else:
            r = by_code.get(p.number)
            if r and r["name"] != p.name:
                r = None
        if not r:
            raise HTTPException(409, "가입이 확정된 이용자의 이름과 회원번호를 확인해 주세요.")
        picked.append(r)
    return center_spaces.ordered(picked[0], picked[1:])


def snapshot(row: dict, rows: list[dict]):
    # Keep an encrypted history with visit-specific aliases, never raw names,
    # dates of birth or reusable membership numbers.
    return {
        **row,
        "attendees": [
            {k: r[k] for k in ("key", "leader", "age_band", "gender", "resident")} for r in rows
        ],
    }


@router.post("/{site}/usage/{ref}/correction")
def correct(site: UUID, ref: UUID, data: Correction, ctx: Admin = Depends(admin)):
    ctx.owner()
    branch(ctx, site)
    room = applications.resource_lock(ctx, site, data.resource_id)
    row = read_visit(ctx, site, ref, lock=True)
    if row["version"] != data.version:
        raise HTTPException(409, "실적이 이미 변경됐습니다. 다시 확인해 주세요.")
    old = current(ctx, site, ref)
    before = snapshot(row, old)
    now = epoch()
    values = dict(
        resource_id=row["resource_id"],
        room=row["room"],
        category=row["category"],
        program=row["program"],
    )
    start, end = row["started_at"], row["finished_at"]
    if data.void:
        if (
            row["voided"]
            or data.attendees
            or data.resource_id != row["resource_id"]
            or (data.started_at, data.finished_at) != (start, end)
        ):
            raise HTTPException(422, "기존 이용 내역 그대로 집계 제외를 선택해 주세요.")
        people = []
    else:
        if room["kind"] != "room" or (data.resource_id != row["resource_id"] and room["archived"]):
            raise HTTPException(422, "변경할 공간을 확인하세요.")
        if (
            data.resource_id != row["resource_id"]
            or (data.started_at, data.finished_at) != (start, end)
            or row["voided"]
        ):
            validate_time(ctx, site, ref, data, room, now)
        if data.resource_id != row["resource_id"]:
            values = dict(
                resource_id=data.resource_id,
                room=room["name"],
                category=center_spaces.category(room),
                program=room["center_program"] or center_spaces.category(room),
            )
        start, end = data.started_at, data.finished_at
        people = roster(ctx, site, data, old, now)
        center_spaces.check_period(ctx, site, people, start, end, now, ref, historical=True)
    ctx.conn.execute(
        """DELETE FROM center_participants WHERE org_id=%s AND site_id=%s
                         AND application_id=%s AND actual""",
        (ctx.org, site, ref),
    )
    if people:
        center_spaces.record(
            ctx,
            site,
            ref,
            people,
            at=start,
            limits=row["age_limits"],
            area=row["area"],
            previous_residents={r["subject"]: r["resident"] for r in old},
        )
    ctx.conn.execute(
        """UPDATE center_visits SET resource_id=%s,room=%s,category=%s,program=%s,voided=%s
             WHERE org_id=%s AND site_id=%s AND application_id=%s""",
        (*values.values(), data.void, ctx.org, site, ref),
    )
    ctx.conn.execute(
        """UPDATE applications SET started_at=%s,finished_at=%s,updated_at=%s,version=version+1
             WHERE org_id=%s AND site_id=%s AND id=%s""",
        (start, end, now, ctx.org, site, ref),
    )
    after = snapshot(read_visit(ctx, site, ref), current(ctx, site, ref))
    if {**before, "version": after["version"]} == after:
        raise HTTPException(422, "변경할 항목을 선택해 주세요.")
    audit_id = uuid4()
    iv = os.urandom(12)
    notes = {"reason": data.reason, "before": before, "after": after}
    sealed = iv + audit_key(ctx, site, ref).encrypt(
        iv, canonical(jsonable_encoder(notes)), audit_id.bytes
    )
    ctx.conn.execute(
        """INSERT INTO center_corrections(org_id,site_id,id,application_id,actor_id,changed_at,detail_box)
             VALUES (%s,%s,%s,%s,%s,%s,%s)""",
        (ctx.org, site, audit_id, ref, ctx.actor, now, sealed),
    )
    ctx.audit("center.corrected", ref, site)
    return {"version": after["version"]}
