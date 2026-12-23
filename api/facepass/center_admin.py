"""Branch-scoped closures and facility use administration."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import model_validator

from . import applications, occupancy
from .auth import Admin, admin
from .db import needed
from .forms import active_site
from .schema import Data, Label, Stamp
from .security import epoch

router = APIRouter(prefix="/v1/admin/center", tags=["센터 시설 이용 관리"])


class Block(Data):
    resource_id: UUID
    starts: Stamp
    ends: Stamp
    reason: Literal["club", "festival", "rental", "closed"]
    detail: Label | Literal[""] = ""

    @model_validator(mode="after")
    def valid(self):
        if self.ends <= self.starts or self.ends > 4102444800:
            raise ValueError("이용불가 시작과 종료 일시를 확인해 주세요.")
        return self


def branch(ctx: Admin, site: UUID):
    ctx.contract.require("facility_visit", "room", "room_rules")
    ctx.allow_site(site)
    active_site(ctx, site)


@router.get("/{site}/blocks")
def blocks(site: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("facility_blocks")
    branch(ctx, site)
    return ctx.conn.execute(
        """SELECT b.id,b.resource_id,r.name,b.starts,b.ends,b.reason,b.detail
        FROM center_blocks b JOIN resources r ON (b.org_id,b.site_id,b.resource_id)=(r.org_id,r.site_id,r.id)
        WHERE b.org_id=%s AND b.site_id=%s AND b.ends>%s AND NOT r.archived
        ORDER BY b.starts,r.name,b.id""",
        (ctx.org, site, epoch()),
    ).fetchall()


@router.post("/{site}/blocks", status_code=201)
def add_block(site: UUID, data: Block, ctx: Admin = Depends(admin)):
    ctx.contract.require("facility_blocks")
    branch(ctx, site)
    asset = applications.resource_lock(ctx, site, data.resource_id)
    now = epoch()
    if asset["kind"] != "room" or asset["archived"] or data.ends <= now:
        raise HTTPException(422, "사용 중인 공간과 일정을 확인해 주세요.")
    periods = occupancy.occupied(ctx, site, [asset], data.starts, data.ends, now)[asset["id"]]
    if occupancy.peak(periods, data.starts, data.ends):
        raise HTTPException(409, "예약·현장 이용 또는 다른 이용불가 일정과 겹칩니다.")
    result = ctx.conn.execute(
        """INSERT INTO center_blocks(org_id,site_id,resource_id,starts,ends,reason,detail)
           VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (ctx.org, site, data.resource_id, data.starts, data.ends, data.reason, data.detail),
    ).fetchone()
    ctx.audit("center.blocked", result["id"], site)
    return result


@router.delete("/{site}/blocks/{ref}", status_code=204)
def unblock(site: UUID, ref: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("facility_blocks")
    branch(ctx, site)
    row = needed(
        ctx.conn.execute(
            "SELECT resource_id FROM center_blocks WHERE org_id=%s AND site_id=%s AND id=%s",
            (ctx.org, site, ref),
        ).fetchone()
    )
    applications.resource_lock(ctx, site, row["resource_id"])
    needed(
        ctx.conn.execute(
            "DELETE FROM center_blocks WHERE org_id=%s AND site_id=%s AND id=%s RETURNING id",
            (ctx.org, site, ref),
        ).fetchone()
    )
    ctx.audit("center.unblocked", ref, site)
