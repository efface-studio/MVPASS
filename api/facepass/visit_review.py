"""Immutable attendance adjustments and conflict-checked reservation changes."""

from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field

from .auth import Admin, admin
from .db import needed
from .schema import Data, Label, Stamp
from .security import Settings, canonical, epoch
from .visits import eligible, visit_seal

router = APIRouter(prefix="/v1/admin", tags=["이용 기록 정정"])


def change_seal(cfg: Settings, row: dict) -> bytes:
    fields = (
        "org_id",
        "site_id",
        "visit_id",
        "revision",
        "action",
        "actor_id",
        "is_platform",
        "reason",
        "changed_at",
    )
    return cfg.mac("visit-change", canonical([str(row[k]) for k in fields]))


def append_change(ctx: Admin, site: UUID, visit: UUID, revision: int, action: str, reason: str):
    entry = dict(
        org_id=ctx.org,
        site_id=site,
        visit_id=visit,
        revision=revision + 1,
        action=action,
        actor_id=ctx.actor,
        is_platform=ctx.platform,
        reason=reason,
        changed_at=epoch(),
    )
    entry["seal"] = change_seal(ctx.cfg, entry)
    try:
        ctx.conn.execute(
            """INSERT INTO visit_changes(org_id,site_id,visit_id,revision,action,actor_id,is_platform,reason,changed_at,seal)
               VALUES (%(org_id)s,%(site_id)s,%(visit_id)s,%(revision)s,%(action)s,
               %(actor_id)s,%(is_platform)s,%(reason)s,%(changed_at)s,%(seal)s)""",
            entry,
        )
    except (psycopg.errors.UniqueViolation, psycopg.errors.CheckViolation) as exc:
        raise HTTPException(409, "이미 처리됐거나 같은 출석·예약 이용 기록이 있습니다.") from exc
    ctx.audit("visit." + action, visit, site)


class Review(Data):
    action: Literal["void", "restore"]
    reason: Label
    revision: int = Field(ge=0, strict=True)


def find_visit(ctx: Admin, visit: UUID):
    row = needed(
        ctx.conn.execute(
            "SELECT * FROM visits WHERE org_id=%s AND id=%s", (ctx.org, visit)
        ).fetchone()
    )
    ctx.allow_site(row["site_id"])
    if row["purpose"] not in ctx.contract.purposes:
        raise HTTPException(403, "이용 기록에 접근할 수 없습니다.")
    if row["seal"] != visit_seal(ctx.cfg, row):
        raise HTTPException(409, "기록의 무결성을 확인할 수 없습니다.")
    return row


def verify_changes(ctx: Admin, record: dict):
    rows = ctx.conn.execute(
        """SELECT c.*,a.login FROM visit_changes c LEFT JOIN admins a
             ON (a.org_id,a.id)=(c.org_id,c.actor_id) AND NOT c.is_platform
             WHERE c.org_id=%s AND c.visit_id=%s ORDER BY c.revision""",
        (ctx.org, record["id"]),
    ).fetchall()
    voided = False
    items = []
    for index, row in enumerate(rows, 1):
        if (
            row["seal"] != change_seal(ctx.cfg, row)
            or row["revision"] != index
            or row["site_id"] != record["site_id"]
            or voided != (row["action"] == "restore")
        ):
            raise HTTPException(409, "정정 내역의 무결성을 확인할 수 없습니다.")
        voided = row["action"] == "void"
        items.append(
            dict(
                action=row["action"],
                reason=row["reason"],
                changed_at=row["changed_at"],
                handler=row["login"]
                or ("서비스 운영 " if row["is_platform"] else "담당자 ") + str(row["actor_id"])[:8],
            )
        )
    if len(rows) != record["revision"] or voided != record["voided"]:
        raise HTTPException(409, "정정 상태를 확인할 수 없습니다.")
    return items


@router.get("/visits/{visit_id}/changes")
def review_history(visit_id: UUID, ctx: Admin = Depends(admin)):
    record = find_visit(ctx, visit_id)
    return dict(items=verify_changes(ctx, record), revision=record["revision"])


@router.post("/visits/{visit_id}/changes", status_code=204)
def review_visit(visit_id: UUID, data: Review, ctx: Admin = Depends(admin)):
    site = find_visit(ctx, visit_id)["site_id"]
    ctx.workplace(site, lock=True)
    record = find_visit(ctx, visit_id)
    ctx.contract.require("manual" if record["purpose"] == "attendance" else "reservation")
    if record["revision"] != data.revision or record["voided"] != (data.action == "restore"):
        raise HTTPException(409, "기록이 변경됐습니다. 목록을 다시 확인해 주세요.")
    verify_changes(ctx, record)
    if data.action == "restore" and record["reservation_id"]:
        if not ctx.conn.execute(
            """SELECT 1 FROM reservations WHERE org_id=%s AND site_id=%s AND id=%s
             AND canceled_at IS NULL AND user_id=%s AND starts<=%s AND ends>%s FOR UPDATE""",
            (
                ctx.org,
                site,
                record["reservation_id"],
                record["user_id"],
                record["moment"],
                record["moment"],
            ),
        ).fetchone():
            raise HTTPException(409, "예약이 취소됐거나 시간이 바뀌어 복원할 수 없습니다.")
    append_change(ctx, site, visit_id, data.revision, data.action, data.reason)


class Move(Data):
    site_id: UUID
    before_start: Stamp
    before_end: Stamp
    starts: Stamp
    ends: Stamp
    reason: Label


@router.put("/reservations/{reservation_id}/time", status_code=204)
def move_reservation(reservation_id: UUID, data: Move, ctx: Admin = Depends(admin)):
    ctx.contract.require("reservation")
    site = ctx.allow_site(data.site_id)
    if not ctx.workplace(site, lock=True)["enabled"]:
        raise HTTPException(409, "비활성 사업장입니다.")
    key = (ctx.org, site, reservation_id)
    row = needed(
        ctx.conn.execute(
            """SELECT * FROM reservations WHERE org_id=%s AND site_id=%s AND id=%s FOR UPDATE""",
            key,
        ).fetchone()
    )
    old = (row["starts"], row["ends"])
    now = epoch()
    if (
        old != (data.before_start, data.before_end)
        or row["canceled_at"]
        or row["ends"] <= now
        or ctx.conn.execute(
            "SELECT 1 FROM active_visits WHERE org_id=%s AND site_id=%s AND reservation_id=%s", key
        ).fetchone()
    ):
        raise HTTPException(409, "변경하거나 이용을 마친 예약입니다. 목록을 확인해 주세요.")
    if (
        old == (data.starts, data.ends)
        or data.starts >= data.ends
        or data.ends <= now
        or not eligible(ctx, site, row["user_id"], data.starts, data.ends)
    ):
        raise HTTPException(409, "새 예약 시간과 사용자의 이용 기간을 확인해 주세요.")
    if ctx.conn.execute(
        """SELECT 1 FROM reservations WHERE org_id=%s AND site_id=%s AND id<>%s
           AND user_id=%s AND canceled_at IS NULL AND starts<%s AND ends>%s""",
        (*key, row["user_id"], data.ends, data.starts),
    ).fetchone():
        raise HTTPException(409, "같은 시간에 이미 예약된 서비스가 있습니다.")
    ctx.conn.execute(
        """INSERT INTO reservation_moves(org_id,site_id,reservation_id,actor_id,is_platform,
            before_start,before_end,starts,ends,reason) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (*key, ctx.actor, ctx.platform, *old, data.starts, data.ends, data.reason),
    )
    ctx.conn.execute(
        "UPDATE reservations SET starts=%s,ends=%s WHERE org_id=%s AND site_id=%s AND id=%s",
        (data.starts, data.ends, *key),
    )
    ctx.audit("reservation.moved", reservation_id, site)


@router.get("/reservations/{reservation_id}/moves")
def move_history(reservation_id: UUID, site_id: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("reservation")
    ctx.allow_site(site_id)
    return {
        "items": ctx.conn.execute(
            """SELECT m.before_start,m.before_end,m.starts,m.ends,m.reason,
        extract(epoch from m.changed_at)::bigint AS changed_at,
        COALESCE(a.login,'서비스 운영 '||left(m.actor_id::text,8)) AS handler
        FROM reservation_moves m LEFT JOIN admins a ON (a.org_id,a.id)=(m.org_id,m.actor_id) AND NOT m.is_platform
        WHERE m.org_id=%s AND m.site_id=%s AND m.reservation_id=%s ORDER BY m.changed_at DESC,m.id""",
            (ctx.org, site_id, reservation_id),
        ).fetchall()
    }
