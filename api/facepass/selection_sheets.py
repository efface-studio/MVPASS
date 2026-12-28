"""Lists filtered on the client send only their IDs. Re-read values with the same RLS."""

from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field

from . import admin as directory
from . import applications, center_admin, center_review, forms, sheets
from .auth import Admin, admin
from .schema import Data

router = APIRouter(prefix="/v1/admin/exports", tags=["Excel 다운로드"])


class Selection(Data):
    ids: list[UUID] = Field(max_length=sheets.MAX_ROWS)
    site_id: UUID | None = None
    day: date | None = None


@router.post("/{name}.xlsx")
def selected(
    name: Literal["sites", "resources", "devices", "events", "usage", "blocks", "responses"],
    data: Selection,
    ctx: Admin = Depends(admin),
):
    sheets.require(ctx)
    site = ctx.allow_site(data.site_id)
    if name == "sites":
        rows = [r for r in directory.sites(ctx) if not site or r["id"] == site]
    elif name == "devices":
        rows = directory.devices(site, ctx)
    elif name == "resources":
        rows = applications.resources(site, True, ctx)
    elif site is None:
        raise HTTPException(422, "사업장을 지정해 주세요.")
    elif name == "responses":
        if len(data.ids) != 1:
            raise HTTPException(422, "행사 하나를 선택해 주세요.")
        counts = applications.results(site, data.ids[0], ctx)
        return sheets.admin_file(
            ctx,
            name,
            site,
            [
                {"question": group["label"], "option": value, "count": count}
                for group in counts
                for value, count in group["choices"].items()
            ],
        )
    elif name == "events":
        rows = forms.list_events(site, ctx)
    elif name == "blocks":
        rows = center_admin.blocks(site, ctx)
    elif data.day is not None:
        rows = center_review.daily(site, data.day, ctx)
    else:
        raise HTTPException(422, "이용 날짜를 선택해 주세요.")
    pool = {r["id"]: r for r in rows}
    if len(set(data.ids)) != len(data.ids) or not set(data.ids).issubset(pool):
        raise HTTPException(409, "목록이 변경됐습니다. 다시 조회한 뒤 내려받아 주세요.")
    return sheets.admin_file(ctx, name, site, [pool[k] for k in data.ids])
