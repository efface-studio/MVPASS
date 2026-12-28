"""Site-level admission ledger. No names or phone numbers for walk-in parties."""

from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg.types.json import Jsonb
from pydantic import Field, StrictBool

from . import event_queue, sheets
from .auth import Admin, admin
from .db import Scope
from .device import Terminal
from .forms import active_site, event_for_update
from .resource_policy import KST
from .schema import Data
from .security import epoch

router = APIRouter(prefix="/v1/admin", tags=["현장 입퇴장"])
AGES = ("유아", "초등학생", "중학생", "고등학생", "학교 밖 청소년", "20~24세", "성인")
COLUMNS = [f"{age} · {sex}" for age in AGES for sex in ("남", "여")]


class Settings(Data):
    event_attendance: StrictBool = False
    member_visits: StrictBool = False
    guest_visits: StrictBool = False
    groups: StrictBool = False
    demographics: StrictBool = False
    max_party: int = Field(default=30, ge=1, le=1000, strict=True)
    capacity: int = Field(default=0, ge=0, le=100000, strict=True)
    duration: int = Field(default=180, ge=5, le=1440, strict=True)


class Edit(Data):
    revision: int = Field(ge=0, le=2147483647, strict=True)
    settings: Settings


def config(ctx: Scope, site: UUID) -> tuple[int, Settings]:
    row = ctx.conn.execute(
        "SELECT revision,settings FROM desk_settings WHERE org_id=%s AND site_id=%s",
        (ctx.org, site),
    ).fetchone()
    if row:
        return row["revision"], Settings.model_validate(row["settings"])
    return 0, Settings()


def access(ctx: Admin, site: UUID):
    ctx.contract.require("frontdesk")
    ctx.allow_site(site)
    active_site(ctx, site)


@router.get("/desk-settings/{site}")
def read(site: UUID, ctx: Admin = Depends(admin)):
    access(ctx, site)
    revision, settings = config(ctx, site)
    return {"revision": revision, "settings": settings, "columns": COLUMNS}


@router.put("/desk-settings/{site}")
def update(site: UUID, data: Edit, ctx: Admin = Depends(admin)):
    ctx.contract.require("frontdesk")
    ctx.allow_site(site)
    if not ctx.workplace(site, lock=True)["enabled"]:
        raise HTTPException(409, "비활성 사업장입니다.")
    if data.revision != config(ctx, site)[0]:
        raise HTTPException(409, "다른 관리자가 변경했습니다. 설정을 다시 불러와 주세요.")
    s = data.settings
    if s.member_visits and not (ctx.contract.has("kiosk_login") or ctx.contract.has("qr")):
        raise HTTPException(409, "회원 입장에는 회원 로그인 또는 QR 확인이 필요합니다.")
    if s.groups and s.max_party < 2:
        raise HTTPException(422, "단체 최대 인원은 2명 이상으로 설정하세요.")
    ctx.conn.execute(
        """INSERT INTO desk_settings(org_id,site_id,settings) VALUES (%s,%s,%s)
        ON CONFLICT(org_id,site_id) DO UPDATE SET settings=excluded.settings,revision=desk_settings.revision+1""",
        (ctx.org, site, Jsonb(s.model_dump())),
    )
    ctx.audit("desk.settings", site, site)
    return read(site, ctx)


def occupied(ctx: Scope, site: UUID, now: int):
    return ctx.conn.execute(
        """SELECT coalesce(sum(headcount),0) AS n FROM desk_visits
           WHERE org_id=%s AND site_id=%s AND departed IS NULL AND expires>%s""",
        (ctx.org, site, now),
    ).fetchone()["n"]


@router.get("/desk-visits/{site}")
def recent(
    site: UUID,
    active: bool = True,
    offset: int = Query(0, ge=0, le=1000000),
    ctx: Admin = Depends(admin),
    excel: bool = False,
):
    if excel:
        sheets.require(ctx)
        offset = 0
    access(ctx, site)
    now = epoch()
    today = int(
        datetime.fromtimestamp(now, KST)
        .replace(hour=0, minute=0, second=0, microsecond=0)
        .timestamp()
    )
    current = ctx.conn.execute(
        """SELECT coalesce(sum(headcount) FILTER (WHERE event_id IS NULL),0) AS arrivals,
           coalesce(sum(headcount) FILTER (WHERE event_id IS NOT NULL),0) AS participants
           FROM desk_visits WHERE org_id=%s AND site_id=%s AND entered>=%s""",
        (ctx.org, site, today),
    ).fetchone()
    rows = ctx.conn.execute(
        """SELECT v.id,v.device_id,d.name AS device,v.entered,v.expires,v.departed,v.headcount,v.distribution,
           v.member_id IS NOT NULL AS member,e.name AS event
           FROM desk_visits v JOIN devices d ON (d.org_id,d.site_id,d.id)=(v.org_id,v.site_id,v.device_id)
           LEFT JOIN events e ON (e.org_id,e.site_id,e.id)=(v.org_id,v.site_id,v.event_id)
           WHERE v.org_id=%s AND v.site_id=%s AND (NOT %s OR (v.departed IS NULL AND v.expires>%s))
           ORDER BY v.entered DESC,v.id DESC LIMIT %s OFFSET %s""",
        (ctx.org, site, active, now, sheets.FETCH_ROWS if excel else 31, offset),
    ).fetchall()
    if excel:
        for r in rows:
            r["display_state"] = (
                "퇴장" if r["departed"] else "만료" if r["expires"] <= now else "이용 중"
            )
        return sheets.admin_file(ctx, "desk", site, rows)
    return {
        **current,
        "current": occupied(ctx, site, now),
        "now": now,
        "items": rows[:30],
        "more": len(rows) > 30,
    }


def leave(ctx: Scope, site: UUID, ref: UUID, *, staff: bool = False):
    now = epoch()
    done = ctx.conn.execute(
        """UPDATE desk_visits SET departed=%s WHERE org_id=%s AND site_id=%s AND id=%s
           AND event_id IS NULL AND departed IS NULL AND expires>%s RETURNING headcount""",
        (now, ctx.org, site, ref, now),
    ).fetchone()
    if not done:
        raise HTTPException(409, "이미 퇴장했거나 이용 시간이 끝났습니다.")
    ctx.audit("desk.staff_leave" if staff else "desk.leave", ref, site)
    return done


@router.post("/desk-visits/{site}/{ref}/leave")
def close(site: UUID, ref: UUID, ctx: Admin = Depends(admin)):
    access(ctx, site)
    return leave(ctx, site, ref, staff=True)


def current_visit(t: Terminal, member: UUID):
    return t.conn.execute(
        """SELECT id,entered,expires,headcount FROM desk_visits WHERE org_id=%s AND site_id=%s
           AND member_id=%s AND departed IS NULL AND expires>%s LIMIT 1""",
        (t.org, t.site, member, epoch()),
    ).fetchone()


def enter(
    t: Terminal,
    request_id: UUID,
    member: UUID | None,
    event: UUID | None,
    count: int,
    distribution: list[int] | None,
    ticket: bytes | None,
    revision: int,
    event_revision: int = 0,
):
    t.contract.require("frontdesk")
    current, s = config(t, t.site)
    if current != revision:
        raise HTTPException(409, "입장 설정이 바뀌었습니다. 새로 시작해 주세요.")
    if distribution is not None and (
        not s.demographics
        or member
        or len(distribution) != len(COLUMNS)
        or min(distribution) < 0
        or sum(distribution) != count
    ):
        raise HTTPException(422, "연령별 인원 합계와 전체 인원을 확인해 주세요.")
    if count < 1 or (count > 1 and (not s.groups or count > s.max_party)):
        raise HTTPException(422, "단체 인원 한도를 확인해 주세요.")
    if event:
        t.contract.require("visitor")
        row = event_for_update(t, t.site, event)
        now = epoch()
        if (
            member
            or not row["enabled"]
            or not row["group_checkin"]
            or row["revision"] != event_revision
            or not row["starts"] <= now < row["ends"]
        ):
            raise HTTPException(409, "지금은 이 행사의 현장 인원 접수를 받지 않습니다.")
        counts = event_queue.counts(t, t.site, event)
        if counts["waiting"] or counts["occupied"] + count > row["units"]:
            raise HTTPException(409, "대기자가 있거나 행사 잔여석이 부족합니다.")
    else:
        if (member and (not s.member_visits or count != 1)) or (
            not member and not (s.guest_visits if count == 1 else s.groups)
        ):
            raise HTTPException(409, "현재 이 방식으로 입장할 수 없습니다.")
        # The workplace is already share-locked by the signed device request.
        # Serialize admissions across kiosks without upgrading that lock.
        t.conn.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", ("frontdesk:" + str(t.site),)
        )
        now = epoch()
        if member and current_visit(t, member):
            raise HTTPException(409, "이미 입장했습니다. 퇴장 후 다시 입장해 주세요.")
        if s.capacity and occupied(t, t.site, now) + count > s.capacity:
            raise HTTPException(409, "남은 입장 정원이 부족합니다.")
    result = t.conn.execute(
        """INSERT INTO desk_visits(org_id,site_id,device_id,request_id,member_id,event_id,entered,expires,departed,
           headcount,distribution,ticket_digest)
           VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id,expires""",
        (
            t.org,
            t.site,
            t.actor,
            request_id,
            member,
            event,
            now,
            now + s.duration * 60,
            now if event else None,
            count,
            Jsonb(distribution) if distribution else None,
            ticket if not member and not event else None,
        ),
    ).fetchone()
    t.audit("desk.group_event" if event else "desk.enter", result["id"], t.site)
    return result
