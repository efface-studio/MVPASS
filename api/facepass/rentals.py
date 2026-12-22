"""Optional pickup-based rentals, sharing the ordinary resource ledger."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import Field, model_validator

from .auth import Admin, admin
from .db import Scope, needed
from .schema import Data, Label
from .security import epoch

router = APIRouter(prefix="/v1/admin", tags=["물품 대여 정책"])


class Rules(Data):
    max_quantity: int = Field(ge=1, le=99, strict=True)
    duration_minutes: int = Field(ge=1, le=1440, strict=True)
    pickup_minutes: int = Field(ge=1, le=1440, strict=True)
    pickup: Label
    return_place: Label
    members_only: bool = Field(strict=True)
    self_service: bool = Field(strict=True)
    linked_ids: list[UUID] = Field(max_length=30)

    @model_validator(mode="after")
    def valid(self):
        if len(set(self.linked_ids)) != len(self.linked_ids):
            raise ValueError("같은 연계 물품을 두 번 선택할 수 없습니다.")
        return self


class Edit(Data):
    revision: int = Field(ge=0, strict=True)
    settings: Rules | None


class Loan(Data):
    revision: int = Field(ge=1, strict=True)
    linked_id: UUID | None = None


def stored(ctx: Scope, site: UUID, ref: UUID):
    return ctx.conn.execute(
        "SELECT settings,revision FROM rental_rules WHERE org_id=%s AND site_id=%s AND resource_id=%s",
        (ctx.org, site, ref),
    ).fetchone() or {"settings": None, "revision": 0}


def item(ctx: Scope, site: UUID, ref: UUID):
    return needed(
        ctx.conn.execute(
            "SELECT id,units FROM resources WHERE org_id=%s AND site_id=%s AND id=%s AND kind='item' AND NOT archived",
            (ctx.org, site, ref),
        ).fetchone()
    )


@router.get("/rental-rules/{site}/{ref}")
def read(site: UUID, ref: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("item", "item_rules")
    ctx.allow_site(site)
    ctx.workplace(site)
    item(ctx, site, ref)
    return stored(ctx, site, ref)


@router.put("/rental-rules/{site}/{ref}")
def update(site: UUID, ref: UUID, data: Edit, ctx: Admin = Depends(admin)):
    ctx.contract.require("item", "item_rules")
    ctx.allow_site(site)
    if not ctx.workplace(site, lock=True)["enabled"]:
        raise HTTPException(409, "비활성 사업장입니다.")
    asset = item(ctx, site, ref)
    if stored(ctx, site, ref)["revision"] != data.revision:
        raise HTTPException(409, "다른 관리자가 대여 조건을 바꿨습니다. 다시 불러와 주세요.")
    rules = data.settings
    if rules:
        if rules.max_quantity > asset["units"]:
            raise HTTPException(422, "대여 한도는 보유 수량보다 클 수 없습니다.")
        if rules.members_only and not ctx.contract.has("member"):
            raise HTTPException(409, "회원 전용 대여에는 회원 가입·로그인 기능이 필요합니다.")
        if rules.linked_ids:
            rows = ctx.conn.execute(
                """SELECT id FROM resources WHERE org_id=%s AND site_id=%s AND kind='item'
                   AND id=ANY(%s) AND id<>%s AND NOT archived""",
                (ctx.org, site, rules.linked_ids, ref),
            ).fetchall()
            if len(rows) != len(rules.linked_ids):
                raise HTTPException(422, "같은 사업장의 다른 물품을 연계해 주세요.")
    result = ctx.conn.execute(
        """INSERT INTO rental_rules(org_id,site_id,resource_id,settings) VALUES(%s,%s,%s,%s)
           ON CONFLICT(org_id,site_id,resource_id) DO UPDATE SET settings=excluded.settings,revision=rental_rules.revision+1
           RETURNING settings,revision""",
        (ctx.org, site, ref, Jsonb(rules.model_dump(mode="json")) if rules else None),
    ).fetchone()
    ctx.audit("item.rules_updated" if rules else "item.rules_reset", ref, site)
    return result


def describe(ctx: Scope, site: UUID, assets: list[dict]):
    if not ctx.contract.has("item"):
        return
    ids = [r["id"] for r in assets if r["kind"] == "item"]
    if not ids:
        return
    rows = ctx.conn.execute(
        """SELECT resource_id,revision,settings FROM rental_rules
        WHERE org_id=%s AND site_id=%s AND resource_id=ANY(%s) AND settings IS NOT NULL""",
        (ctx.org, site, ids),
    ).fetchall()
    if not rows:
        return
    rules = {r["resource_id"]: {**r["settings"], "revision": r["revision"]} for r in rows}
    linked = {UUID(ref) for rule in rules.values() for ref in rule["linked_ids"]}
    if linked:
        active = ctx.conn.execute(
            """SELECT id FROM resources WHERE org_id=%s AND site_id=%s AND kind='item'
               AND id=ANY(%s) AND enabled AND NOT archived""",
            (ctx.org, site, list(linked)),
        ).fetchall()
        visible = {str(r["id"]) for r in active}
        for rule in rules.values():
            rule["linked_ids"] = [ref for ref in rule["linked_ids"] if ref in visible]
    now = epoch()
    occupied = ctx.conn.execute(
        """SELECT resource_id,quantity,linked_id FROM applications WHERE org_id=%s AND site_id=%s AND kind='item'
           AND (resource_id=ANY(%s) OR linked_id=ANY(%s)) AND
           (state='in_use' OR (state='approved' AND starts<=%s AND coalesce(pickup_until,ends)>%s))""",
        (ctx.org, site, ids, ids, now, now),
    ).fetchall()
    used = {}
    for a in occupied:
        for ref, count in ((a["resource_id"], a["quantity"]), (a["linked_id"], 1)):
            if ref:
                used[ref] = used.get(ref, 0) + count
    for asset in assets:
        rule = rules.get(asset["id"])
        if rule:
            if ctx.contract.has("item_rules"):
                asset["rental"] = {
                    **rule,
                    "available": max(0, asset["units"] - used.get(asset["id"], 0)),
                }
            else:
                # A plan change must not silently open a member-only item to guests.
                asset["rental_closed"] = True


def lock_items(ctx: Scope, site: UUID, ref: UUID, linked: UUID | None):
    ids = [ref, linked] if linked else [ref]
    rows = ctx.conn.execute(
        """SELECT id,kind,name,units,archived,enabled FROM resources WHERE org_id=%s AND site_id=%s
            AND id=ANY(%s) ORDER BY id FOR UPDATE""",
        (ctx.org, site, ids),
    ).fetchall()
    if len(rows) != len(ids):
        raise HTTPException(404, "대여 물품을 다시 선택해 주세요.")
    if any(r["kind"] != "item" for r in rows):
        raise HTTPException(409, "대여 가능한 물품을 선택해 주세요.")
    by_id = {r["id"]: r for r in rows}
    return by_id[ref], by_id.get(linked)


def terms(
    ctx: Scope,
    site: UUID,
    resource: dict,
    other: dict | None,
    loan: Loan | None,
    quantity: int,
    member: UUID | None,
):
    config = stored(ctx, site, resource["id"])
    primary = config["settings"]
    if not primary and not loan:
        return None
    ctx.contract.require("item_rules")
    if not primary or not loan or config["revision"] != loan.revision:
        raise HTTPException(409, "대여 조건이 바뀌었습니다. 물품을 다시 선택해 주세요.")
    if other and str(other["id"]) not in primary["linked_ids"]:
        raise HTTPException(409, "연계 가능한 물품을 선택해 주세요.")
    extra = stored(ctx, site, other["id"])["settings"] if other else None
    if primary["members_only"] or (extra and extra["members_only"]):
        if not member or not ctx.contract.has("member"):
            raise HTTPException(409, "본인 확인을 마친 회원만 대여할 수 있는 물품입니다.")
    if quantity > primary["max_quantity"]:
        raise HTTPException(
            409, f"한 번에 최대 {primary['max_quantity']}개까지 대여할 수 있습니다."
        )
    self_service = primary["self_service"] and (not other or bool(extra and extra["self_service"]))
    return {
        "duration_minutes": primary["duration_minutes"],
        "pickup_minutes": primary["pickup_minutes"],
        "self_service": self_service,
        "pickup": primary["pickup"],
        "return_place": primary["return_place"],
        "linked_name": other["name"] if other else None,
    }
