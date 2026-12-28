"""Attendance and reservation redemption share a transaction with the signed decision."""

from datetime import date, datetime
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import model_validator

from . import sheets
from .admin import page
from .auth import Admin, admin
from .db import Scope, needed
from .schema import Data, Label, Stamp
from .security import Settings, canonical, epoch
from .sheets import spreadsheet

router = APIRouter(prefix="/v1/admin", tags=["출석 및 예약"])
KST = ZoneInfo("Asia/Seoul")
Purpose = Literal["attendance", "reservation"]


class Reservation(Data):
    site_id: UUID
    user_id: UUID
    service: Label
    starts: Stamp
    ends: Stamp

    @model_validator(mode="after")
    def interval(self):
        if self.starts >= self.ends:
            raise ValueError("예약 시간을 확인해 주세요")
        return self


class Manual(Data):
    site_id: UUID
    user_id: UUID
    confirmed: Literal[True]
    reservation_id: UUID | None = None
    moment: Stamp | None = None
    reason: Label | None = None

    @model_validator(mode="after")
    def late_entry(self):
        if (self.moment is None) != (self.reason is None) or (
            self.moment is not None and self.reservation_id
        ):
            raise ValueError("지난 출석은 실제 방문 시각과 사유를 함께 입력해 주세요.")
        return self


def eligible(ctx: Scope, site: UUID, user: UUID, start: int, end: int):
    return ctx.conn.execute(
        """SELECT 1 FROM access_permissions p JOIN users u
       ON (p.org_id,p.user_id)=(u.org_id,u.id)
       WHERE p.org_id=%s AND p.site_id=%s AND p.user_id=%s AND p.enabled AND u.enabled
       AND p.starts<=%s AND p.ends>=%s""",
        (ctx.org, site, user, start, end),
    ).fetchone()


def visit_seal(cfg: Settings, row: dict) -> bytes:
    keys = (
        "id",
        "org_id",
        "site_id",
        "user_id",
        "device_id",
        "admin_id",
        "event_id",
        "reservation_id",
        "day",
        "moment",
        "purpose",
        "method",
        "mode",
    )
    # Preserve the exact canonical form used by all previous records.
    if row.get("platform_actor_id") is not None:
        keys += ("platform_actor_id",)
    return cfg.mac("visit", canonical([str(row[k]) for k in keys]))


def record_visit(
    ctx: Scope,
    site: UUID,
    user: UUID,
    purpose: Purpose,
    moment: int,
    *,
    visit_id: UUID | None = None,
    event: UUID | None = None,
    offline: bool = False,
    reservation: UUID | None = None,
    source: Literal["local_face", "local_operator", "qr", "kiosk_login"] | None = None,
) -> str:
    if purpose == "reservation":
        if offline:
            return "online_required"
        bookings = ctx.conn.execute(
            """SELECT id FROM reservations WHERE org_id=%s AND site_id=%s
          AND user_id=%s AND canceled_at IS NULL AND starts<=%s AND ends>%s
          AND (%s::uuid IS NULL OR id=%s) ORDER BY id LIMIT 2 FOR UPDATE""",
            (ctx.org, site, user, moment, moment, reservation, reservation),
        ).fetchall()
        if len(bookings) != 1:
            return "no_reservation"
        reservation = bookings[0]["id"]
    delegated = not event and isinstance(ctx, Admin) and ctx.platform
    row = dict(
        id=visit_id or uuid4(),
        org_id=ctx.org,
        site_id=site,
        user_id=user,
        device_id=ctx.actor if event else None,
        admin_id=None if event or delegated else ctx.actor,
        platform_actor_id=ctx.actor if delegated else None,
        event_id=event,
        reservation_id=reservation,
        day=datetime.fromtimestamp(moment, KST).date(),
        moment=moment,
        purpose=purpose,
        method=source or ("face" if event else "operator"),
        mode="offline" if offline else "online",
    )
    row["seal"] = visit_seal(ctx.cfg, row)
    added = ctx.conn.execute(
        """INSERT INTO visits(id,org_id,site_id,user_id,device_id,admin_id,platform_actor_id,event_id,
        reservation_id,day,moment,purpose,method,mode,seal) VALUES (
        %(id)s,%(org_id)s,%(site_id)s,%(user_id)s,%(device_id)s,%(admin_id)s,%(platform_actor_id)s,%(event_id)s,
        %(reservation_id)s,%(day)s,%(moment)s,%(purpose)s,%(method)s,%(mode)s,%(seal)s)
        ON CONFLICT DO NOTHING RETURNING id""",
        row,
    ).fetchone()
    if not added:
        return "already_attended" if purpose == "attendance" else "already_used"
    return "attended" if purpose == "attendance" else "redeemed"


@router.post("/reservations", status_code=201)
def reserve(data: Reservation, ctx: Admin = Depends(admin)):
    ctx.contract.require("reservation")
    site = data.site_id
    ctx.allow_site(site)
    if (
        not ctx.workplace(site, lock=True)["enabled"]
        or data.ends <= epoch()
        or not eligible(ctx, site, data.user_id, data.starts, data.ends)
    ):
        raise HTTPException(409, "사업장과 사용자의 이용 가능 시간을 확인해 주세요")
    if ctx.conn.execute(
        """SELECT 1 FROM reservations WHERE org_id=%s AND site_id=%s
         AND user_id=%s AND canceled_at IS NULL AND starts<%s AND ends>%s""",
        (ctx.org, site, data.user_id, data.ends, data.starts),
    ).fetchone():
        raise HTTPException(409, "같은 시간에 이미 예약된 서비스가 있습니다")
    booking = ctx.conn.execute(
        """INSERT INTO reservations(org_id,site_id,user_id,service,starts,ends)
        VALUES (%s,%s,%s,%s,%s,%s) RETURNING id""",
        (ctx.org, site, data.user_id, data.service, data.starts, data.ends),
    ).fetchone()
    ctx.audit("reservation.created", booking["id"], site)
    return booking


@router.delete("/reservations/{reservation_id}", status_code=204)
def cancel(reservation_id: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("reservation")
    booking = needed(
        ctx.conn.execute(
            """SELECT site_id FROM reservations
       WHERE org_id=%s AND id=%s AND canceled_at IS NULL FOR UPDATE""",
            (ctx.org, reservation_id),
        ).fetchone()
    )
    if ctx.conn.execute(
        "SELECT 1 FROM active_visits WHERE org_id=%s AND site_id=%s AND reservation_id=%s",
        (ctx.org, booking["site_id"], reservation_id),
    ).fetchone():
        raise HTTPException(409, "이미 사용한 예약입니다")
    ctx.conn.execute(
        """UPDATE reservations SET canceled_at=now() WHERE org_id=%s AND site_id=%s AND id=%s""",
        (ctx.org, booking["site_id"], reservation_id),
    )
    ctx.audit("reservation.canceled", reservation_id, booking["site_id"])


@router.get("/reservations")
def list_bookings(
    site_id: UUID | None = None,
    user_id: UUID | None = None,
    booking_id: UUID | None = None,
    q: str = Query("", max_length=80),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0, le=1000000),
    ctx: Admin = Depends(admin),
    excel: bool = False,
):
    if excel:
        sheets.require(ctx)
        limit, offset = sheets.FETCH_ROWS, 0
    ctx.contract.require("reservation")
    site = ctx.allow_site(site_id)
    result = page(
        ctx.conn.execute(
            """SELECT b.id,b.site_id,b.service,b.user_id,b.starts,b.ends,
        b.canceled_at,v.moment AS used_at,
        EXISTS (SELECT 1 FROM reservation_moves m WHERE (m.org_id,m.site_id,m.reservation_id)=(b.org_id,b.site_id,b.id)) AS moved,u.name AS user_name,u.affiliation,w.name AS site_name,
        count(*) OVER() AS total FROM reservations b JOIN workplaces w
          ON (w.org_id,w.id)=(b.org_id,b.site_id)
        LEFT JOIN users u ON (u.org_id,u.id)=(b.org_id,b.user_id)
        LEFT JOIN active_visits v ON (v.org_id,v.site_id,v.reservation_id)=(b.org_id,b.site_id,b.id)
        WHERE b.org_id=%(org)s AND (%(site)s::uuid IS NULL OR b.site_id=%(site)s)
        AND (%(user)s::uuid IS NULL OR b.user_id=%(user)s)
        AND (%(booking)s::uuid IS NULL OR b.id=%(booking)s)
        AND (%(q)s='' OR strpos(lower(u.name),lower(%(q)s))>0 OR strpos(lower(b.service),lower(%(q)s))>0)
        ORDER BY (b.canceled_at IS NULL AND v.id IS NULL AND b.ends>%(now)s) DESC,
        abs(b.starts-%(now)s),b.id LIMIT %(limit)s OFFSET %(offset)s""",
            dict(
                org=ctx.org,
                site=site,
                user=user_id,
                booking=booking_id,
                q=q,
                now=epoch(),
                limit=limit,
                offset=offset,
            ),
        ).fetchall()
    )
    if excel:
        now = epoch()
        for r in result["items"]:
            r["display_state"] = (
                "이용 완료"
                if r["used_at"]
                else "취소"
                if r["canceled_at"]
                else "계정 없음"
                if not r["user_name"]
                else "기간 종료"
                if r["ends"] <= now
                else "이용 예정"
                if r["starts"] > now
                else "이용 가능"
            )
        return sheets.admin_file(ctx, "bookings", site, result["items"])
    return result


@router.post("/visits", status_code=201)
def confirm(data: Manual, ctx: Admin = Depends(admin)):
    ctx.contract.require("reservation" if data.reservation_id else "manual")
    site = data.site_id
    ctx.allow_site(site)
    active = ctx.workplace(site, lock=True)["enabled"]
    now = epoch()
    actual = data.moment if data.moment is not None else now
    if not now - 7 * 86400 <= actual <= now:
        raise HTTPException(409, "현재부터 지난 7일 이내의 시각만 입력할 수 있습니다.")
    visit_id = uuid4()
    if not active or not eligible(ctx, site, data.user_id, actual, actual + 1):
        raise HTTPException(409, "이용 기간과 계정 상태를 확인해 주세요")
    result = record_visit(
        ctx,
        site,
        data.user_id,
        "reservation" if data.reservation_id else "attendance",
        actual,
        visit_id=visit_id,
        reservation=data.reservation_id,
    )
    if result not in {"attended", "redeemed"}:
        raise HTTPException(
            409,
            {
                "already_attended": "해당 날짜에 이미 출석한 사용자입니다",
                "already_used": "이미 사용한 예약입니다",
                "no_reservation": "지금 사용할 수 있는 예약이 없습니다",
            }[result],
        )
    if data.reason:
        from .visit_review import append_change

        append_change(ctx, site, visit_id, 0, "late", data.reason)
    ctx.audit("operator." + result, data.reservation_id or data.user_id, site)
    return {"result": result, "moment": actual}


@router.get("/visits")
def list_visits(
    site_id: UUID | None = None,
    user_id: UUID | None = None,
    device_id: UUID | None = None,
    day: date | None = None,
    purpose: Purpose | None = None,
    q: str = Query("", max_length=80),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0, le=1000000),
    ctx: Admin = Depends(admin),
    voided: bool = False,
):
    if not ctx.contract.purposes or purpose and purpose not in ctx.contract.purposes:
        raise HTTPException(403, "이 기관에서 사용할 수 없는 이용 기록입니다.")
    if not purpose and len(ctx.contract.purposes) == 1:
        purpose = ctx.contract.purposes[0]
    site = ctx.allow_site(site_id)
    rows = ctx.conn.execute(
        """SELECT v.*,EXISTS(SELECT 1 FROM visit_changes c WHERE c.org_id=v.org_id AND c.visit_id=v.id AND c.revision=1 AND c.action='late') AS late,b.service,u.name AS user_name,u.affiliation,u.employee_no,
        w.name AS site_name,d.name AS device_name,count(*) OVER() AS total
        FROM visits v JOIN workplaces w ON (w.org_id,w.id)=(v.org_id,v.site_id)
        LEFT JOIN reservations b ON (b.org_id,b.site_id,b.id)=(v.org_id,v.site_id,v.reservation_id)
        LEFT JOIN users u ON (u.org_id,u.id)=(v.org_id,v.user_id)
        LEFT JOIN devices d ON (d.org_id,d.id)=(v.org_id,v.device_id)
        WHERE v.org_id=%(org)s AND v.voided=%(voided)s AND (%(site)s::uuid IS NULL OR v.site_id=%(site)s)
        AND (%(user)s::uuid IS NULL OR v.user_id=%(user)s)
        AND (%(device)s::uuid IS NULL OR v.device_id=%(device)s)
        AND (%(day)s::date IS NULL OR v.day=%(day)s)
        AND (%(purpose)s::text IS NULL OR v.purpose=%(purpose)s)
        AND (%(q)s='' OR strpos(lower(u.name),lower(%(q)s))>0 OR strpos(lower(u.employee_no),lower(%(q)s))>0
            OR strpos(lower(u.affiliation),lower(%(q)s))>0 OR strpos(lower(b.service),lower(%(q)s))>0)
        ORDER BY v.moment DESC,v.id LIMIT %(limit)s OFFSET %(offset)s""",
        dict(
            org=ctx.org,
            site=site,
            user=user_id,
            device=device_id,
            q=q,
            voided=voided,
            day=day,
            purpose=purpose,
            limit=limit,
            offset=offset,
        ),
    ).fetchall()
    for row in rows:
        if row["seal"] != visit_seal(ctx.cfg, row):
            raise HTTPException(409, "이용 이력의 무결성을 확인할 수 없습니다")
        for key in ("seal", "org_id", "admin_id", "platform_actor_id", "event_id"):
            row.pop(key)
    return page(rows)


@router.get("/visits.xlsx", response_class=Response)
def export_visits(
    site_id: UUID | None = None,
    user_id: UUID | None = None,
    device_id: UUID | None = None,
    day: date | None = None,
    purpose: Purpose | None = None,
    q: str = Query("", max_length=80),
    ctx: Admin = Depends(admin),
    voided: bool = False,
):
    ctx.contract.require("xlsx")
    if ctx.role == "auditor":
        raise HTTPException(403, "조회 전용 계정은 다운로드할 수 없습니다")
    result = list_visits(site_id, user_id, device_id, day, purpose, q, 10001, 0, ctx, voided)
    data = spreadsheet(
        "출석·이용 기록",
        "facepass-visits.xlsx",
        [
            "일시 (한국 시간)",
            "사용자",
            "소속",
            "사용자 번호",
            "사업장",
            "구분",
            "서비스",
            "확인 방법",
            "단말",
            "연결",
            "처리 상태",
        ],
        [
            [
                datetime.fromtimestamp(r["moment"], KST).strftime("%Y-%m-%d %H:%M:%S"),
                r["user_name"] or "—",
                r["affiliation"] or "—",
                r["employee_no"] or "—",
                r["site_name"],
                "출석" if r["purpose"] == "attendance" else "예약 이용",
                r["service"] or "—",
                {
                    "operator": "담당자 확인",
                    "face": "얼굴인식",
                    "local_face": "단말 얼굴인식",
                    "local_operator": "단말 직접 확인",
                    "qr": "회원 QR",
                    "kiosk_login": "키오스크 로그인",
                }[r["method"]],
                r["device_name"] or "—",
                "단말 동기화"
                if r["method"].startswith("local_") and r["mode"] == "offline"
                else "온라인"
                if r["mode"] == "online"
                else "오프라인",
                "취소됨" if r["voided"] else "사후 입력" if r["late"] else "정상",
            ]
            for r in result["items"]
        ],
    )
    ctx.audit("visits.exported", site=ctx.allow_site(site_id))
    return data
