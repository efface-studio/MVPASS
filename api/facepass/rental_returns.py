"""Partial receipts are versioned per loan. Only released units can return to stock."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import Field, StrictBool

from . import rentals, sheets
from .auth import Admin, admin
from .db import Scope, needed
from .schema import Data
from .security import epoch

router = APIRouter(prefix="/v1/admin", tags=["물품 반납"])
Units = Annotated[int, Field(ge=0, le=100000, strict=True)]


class Parts(Data):
    normal: Units = 0
    damaged: Units = 0
    missing: Units = 0

    @property
    def count(self):
        return self.normal + self.damaged + self.missing


class Return(Data):
    version: int = Field(ge=1, strict=True)
    main: Parts = Field(default_factory=Parts)
    linked: Parts = Field(default_factory=Parts)
    restore: StrictBool = False


def snapshot(row: dict):
    def part(prefix, quantity):
        done = row.get(prefix + "settled", 0)
        # A completed loan predating the ledger was fully returned.
        if row["state"] == "completed":
            done = quantity
        damaged = row.get(prefix + "damaged", 0)
        missing = row.get(prefix + "missing", 0)
        return {
            "normal": done - damaged - missing,
            "damaged": damaged,
            "missing": missing,
            "remaining": quantity - done,
        }

    result = {"main": part("", row["quantity"])}
    if row.get("linked_id"):
        result["linked"] = part("linked_", row["rental"]["linked_count"])
    return result


def record(ctx: Scope, row: dict, now: int, change: Return | None = None, *, public=False):
    site = row["site_id"]
    restore = bool(change and change.restore)
    if row["kind"] != "item" or row["state"] not in (
        ("in_use", "completed") if restore else ("in_use",)
    ):
        raise HTTPException(
            409, "현재 상태에서는 처리할 수 없습니다. 대여 내역을 다시 확인해 주세요."
        )
    if change and change.version != row["version"]:
        raise HTTPException(
            409, "다른 담당자가 처리한 내역이 있습니다. 남은 수량을 다시 확인해 주세요."
        )
    before = snapshot(row)
    if not change:
        change = Return(
            version=row["version"],
            main=Parts(normal=before["main"]["remaining"]),
            linked=Parts(normal=before["linked"]["remaining"]) if "linked" in before else Parts(),
        )
    if not change.main.count and not change.linked.count:
        raise HTTPException(422, "처리할 수량을 1개 이상 입력하세요.")
    if change.linked.count and not row["linked_id"]:
        raise HTTPException(422, "함께 대여한 물품이 없습니다.")
    rentals.lock_items(ctx, site, row["resource_id"], row["linked_id"])
    params = {"org": ctx.org, "site": site, "id": row["id"], "version": row["version"], "now": now}
    operation = "restore" if restore else "self" if public else "return"
    remaining = 0
    entries = []
    for key, prefix, part, ref in (
        ("main", "", change.main, row["resource_id"]),
        ("linked", "linked_", change.linked, row["linked_id"]),
    ):
        status = before.get(key, {"remaining": 0, "damaged": 0, "missing": 0})
        if restore:
            if part.normal or part.damaged > status["damaged"] or part.missing > status["missing"]:
                raise HTTPException(
                    409, "수리 완료·회수 수량이 점검 중이거나 분실된 수량과 맞지 않습니다."
                )
        elif part.count > status["remaining"]:
            raise HTTPException(
                409, "반납 처리 수량이 미반납 수량보다 많습니다. 품목별 수량을 확인해 주세요."
            )
        params[prefix + "settled"] = 0 if restore else part.count
        remaining += status["remaining"] - params[prefix + "settled"]
        params[prefix + "damaged"] = -part.damaged if restore else part.damaged
        params[prefix + "missing"] = -part.missing if restore else part.missing
        if part.count:
            rules = row["conditions"] or {}
            if prefix:
                rules = rules.get("linked") or {}
            ready = now + 60 * rules.get("after", 0)
            entries.append(
                (
                    ctx.org,
                    site,
                    row["id"],
                    ref,
                    row["version"] + 1,
                    operation,
                    part.normal,
                    part.damaged,
                    part.missing,
                    now,
                    ready,
                )
            )
    params["complete"] = not restore and not remaining
    updated = ctx.conn.execute(
        """UPDATE applications SET settled=settled+%(settled)s,damaged=damaged+%(damaged)s,
             missing=missing+%(missing)s,linked_settled=linked_settled+%(linked_settled)s,
             linked_damaged=linked_damaged+%(linked_damaged)s,linked_missing=linked_missing+%(linked_missing)s,
             version=version+1,updated_at=%(now)s,
             state=CASE WHEN %(complete)s THEN 'completed' ELSE state END,
             finished_at=CASE WHEN %(complete)s THEN %(now)s ELSE finished_at END
           WHERE org_id=%(org)s AND site_id=%(site)s AND id=%(id)s AND version=%(version)s RETURNING *""",
        params,
    ).fetchone()
    if not updated:
        raise HTTPException(409, "수량이 변경되었습니다. 반납 내역을 다시 확인해 주세요.")
    for entry in entries:
        ctx.conn.execute(
            """INSERT INTO rental_movements(org_id,site_id,application_id,resource_id,revision,
            operation,normal,damaged,missing,changed_at,ready_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            entry,
        )
    action = (
        "rental.restored"
        if restore
        else "rental.partial"
        if remaining
        else "application.self_completed"
        if public
        else "application.completed"
    )
    ctx.audit(action, row["id"], site)
    if not restore and any(p.damaged or p.missing for p in (change.main, change.linked)):
        ctx.audit("rental.unavailable", row["id"], site)
    return updated


@router.post("/applications/{site}/{ref}/returns")
def return_items(site: UUID, ref: UUID, data: Return, ctx: Admin = Depends(admin)):
    ctx.contract.require("item")
    ctx.allow_site(site)
    row = needed(
        ctx.conn.execute(
            """SELECT * FROM applications WHERE org_id=%s AND site_id=%s AND id=%s AND kind='item' FOR UPDATE""",
            (ctx.org, site, ref),
        ).fetchone()
    )
    updated = record(ctx, row, epoch(), data)
    return {"state": updated["state"], "version": updated["version"], "returns": snapshot(updated)}


@router.get("/rental-movements")
def movements(
    site_id: UUID | None = None,
    ref: UUID | None = None,
    resource_id: UUID | None = None,
    offset: int = Query(0, ge=0, le=1000000),
    limit: int = Query(20, ge=1, le=100),
    excel: bool = False,
    ctx: Admin = Depends(admin),
):
    ctx.contract.require("item")
    site = ctx.allow_site(site_id)
    if excel:
        sheets.require(ctx)
        limit, offset = sheets.FETCH_ROWS, 0
    params = {
        "org": ctx.org,
        "site": site,
        "ref": ref,
        "asset": resource_id,
        "offset": offset,
        "limit": limit,
    }
    rows = ctx.conn.execute(
        """SELECT w.name AS site_name,m.site_id,m.application_id,m.operation,m.changed_at,m.ready_at,
            m.normal,m.damaged,m.missing,m.revision,a.starts,
            CASE WHEN a.resource_id=m.resource_id THEN a.resource_name ELSE a.rental->>'linked_name' END AS item,
            (a.resource_id<>m.resource_id) AS companion,count(*) OVER() AS total
        FROM rental_movements m
        JOIN workplaces w ON (w.org_id,w.id)=(m.org_id,m.site_id)
        JOIN applications a ON (a.org_id,a.site_id,a.id)=(m.org_id,m.site_id,m.application_id)
        WHERE m.org_id=%(org)s AND w.deleted_at IS NULL
          AND (%(site)s::uuid IS NULL OR m.site_id=%(site)s)
          AND (%(ref)s::uuid IS NULL OR m.application_id=%(ref)s)
          AND (%(asset)s::uuid IS NULL OR m.resource_id=%(asset)s)
        ORDER BY m.changed_at DESC,m.application_id,m.revision DESC,companion,m.resource_id
        LIMIT %(limit)s OFFSET %(offset)s""",
        params,
    ).fetchall()
    if excel:
        return sheets.admin_file(ctx, "returns", site, rows)
    return {"items": rows, "total": rows[0]["total"] if rows else 0}
