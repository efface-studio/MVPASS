"""Site-scoped space requests, event registrations and equipment loans."""

import hmac
import json
import os
from typing import Annotated, Literal
from uuid import UUID, uuid4

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.encoders import jsonable_encoder
from psycopg import Connection
from psycopg.types.json import Jsonb
from pydantic import Field, StringConstraints, model_validator

from . import (
    booking_rules,
    branding,
    center_spaces,
    event_queue,
    rental_returns,
    rentals,
    resource_plan,
    resource_policy,
    room_members,
    room_party,
    sheets,
)
from .admin import page
from .auth import Admin, admin
from .db import Scope, bind, connection, needed
from .device import Terminal, terminal
from .features import KINDS, contract_for
from .forms import (
    Photo,
    active_site,
    check_answers,
    event_for_update,
    events,
    published,
    site_form,
)
from .occupancy import check_capacity
from .schema import Data, Digest, FormAnswers, Label, SignedReply, Stamp
from .security import Settings, canonical, epoch
from .tenants import check_origin, registered, resolve, tenant
from .terminal_members import forget, identity

router = APIRouter(tags=["대관·행사·대여"])
Kind = Literal["room", "visitor", "item"]
State = Literal[
    "waiting", "pending", "approved", "declined", "canceled", "in_use", "completed", "expired"
]
Units = Annotated[int, Field(ge=1, le=100000, strict=True)]
SiteKey = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}\.[0-9a-f]{32}\.[0-9a-f]{64}$")]
DAY = 86400
KEEP = 30 * DAY
VERSION = "site-requests-v1"


class PortalChange(Data):
    enabled: bool = Field(strict=True)


class Resource(Data):
    site_id: UUID
    center: center_spaces.SpaceSettings | None = None
    kind: Literal["room", "item"]
    name: Label
    units: Units
    photo: Photo | None = None
    enabled: bool = Field(default=True, strict=True)


class ResourceChange(Data):
    site_id: UUID
    action: Literal["pause", "resume", "archive", "restore"]


class Contact(Data):
    name: Label | Literal[""] = ""
    phone: str = Field(default="", pattern=r"^(0[0-9]{8,10})?$")
    affiliation: Label | Literal[""] = ""
    host: Label | Literal[""] = ""
    purpose: Label | Literal[""] = ""


class Submission(Data):
    party: center_spaces.Party | None = None
    roster: room_party.Roster | None = Field(default=None, repr=False)
    wait: bool = Field(default=False, strict=True)
    nonce: Digest
    kind: Kind
    event_id: UUID | None = None
    form: FormAnswers = Field(default_factory=FormAnswers)
    resource_id: UUID | None = None
    starts: Stamp = 0
    ends: Stamp = 0
    rental: rentals.Loan | None = None
    agreement: Digest | None = None
    linked_agreement: Digest | None = None
    quantity: Units = 1
    contact: Contact
    consent: Literal["site-requests-v1"]

    @model_validator(mode="after")
    def valid(self):
        if self.roster and (self.party or self.kind != "room"):
            raise ValueError("공간 대관에 맞는 동반자 명단을 입력하세요.")
        if self.wait and not self.event_id:
            raise ValueError("행사에서만 대기 신청이 가능합니다.")
        if self.rental:
            if (
                self.kind != "item"
                or bool(self.starts) != bool(self.ends)
                or (self.starts and not 0 < self.ends - self.starts <= 30 * DAY)
                or self.resource_id == self.rental.linked_id
            ):
                raise ValueError("즉시 대여 신청을 확인하세요.")
        elif not self.starts or self.ends <= self.starts or self.ends - self.starts > 30 * DAY:
            raise ValueError("신청 기간은 최대 30일입니다")
        if self.event_id:
            if (
                self.kind != "visitor"
                or self.resource_id
                or self.quantity != 1
                or self.contact.host
                or self.contact.purpose
                or self.contact.affiliation
            ):
                raise ValueError("행사 정보를 확인해 주세요")
        elif self.kind == "visitor":
            if (
                self.resource_id
                or self.quantity != 1
                or not self.contact.host
                or not self.contact.purpose
            ):
                raise ValueError("방문 대상과 목적을 확인해 주세요")
        elif self.resource_id is None or self.contact.host:
            raise ValueError("대상 자원을 확인해 주세요")
        return self


class StaffApplication(Submission):
    site_id: UUID
    member_id: UUID | None = None


class Portal(Data):
    key: SiteKey


class VisitorApplication(Portal, Submission):
    pass


class Receipt(Portal):
    nonce: Digest


DeclineReason = Literal["schedule", "capacity", "eligibility", "incomplete", "policy", "contact"]
DECLINE_REASONS = {
    "schedule": "선택한 시간에 이용할 수 없습니다. 다른 시간으로 다시 신청해 주세요.",
    "capacity": "가능한 인원이나 수량을 초과했습니다. 수량 또는 시간을 조정해 주세요.",
    "eligibility": "신청 대상에 해당하지 않습니다. 이용 자격을 확인해 주세요.",
    "incomplete": "신청 정보가 부족합니다. 안내된 항목을 보완해 다시 신청해 주세요.",
    "policy": "이용 조건에 맞지 않습니다. 해당 기관의 운영 기준을 확인해 주세요.",
    "contact": "자세한 사유와 재신청 방법은 해당 기관에 문의해 주세요.",
}


class Change(Data):
    reason: DeclineReason | None = None

    @model_validator(mode="after")
    def check_reason(self):
        if self.reason and self.action != "decline":
            raise ValueError("반려할 때만 사유를 지정할 수 있습니다.")
        return self

    version: int | None = Field(default=None, ge=1, strict=True)
    action: Literal["approve", "decline", "cancel", "start", "finish", "attend"]


def site_key(cfg: Settings, org: UUID, site: UUID, key_id: UUID) -> str:
    proof = cfg.mac("application-portal", org.bytes + site.bytes + key_id.bytes).hex()
    return f"{org.hex}.{site.hex}.{proof}"


def open_portal(
    request: Request, conn: Connection, link: Portal, *, new_request: bool = False
) -> tuple[Scope, dict]:
    check_origin(request)
    cfg = request.app.state.settings
    org, site, _ = link.key.split(".")
    org, site = UUID(org), UUID(site)
    bind(conn, org, site)
    policy = contract_for(conn, org)
    if (slug := tenant(request, allow_main=True)) and resolve(conn, slug) != org:
        raise HTTPException(404, "이 기관의 신청 링크가 아닙니다.")
    row = conn.execute(
        """SELECT w.name, w.location, o.name AS organization, p.key_id,p.accepting
        FROM workplaces w JOIN application_portals p ON (w.org_id,w.id)=(p.org_id,p.site_id)
        JOIN organizations o ON o.id=w.org_id
        WHERE w.org_id=%s AND w.id=%s AND w.enabled AND w.deleted_at IS NULL AND p.enabled
        FOR SHARE OF w,p""",
        (org, site),
    ).fetchone()
    if (
        not policy.has("online")
        or not row
        or not hmac.compare_digest(link.key, site_key(cfg, org, site, row["key_id"]))
    ):
        raise HTTPException(404, "이 신청 링크는 사용할 수 없습니다. 사업장에 문의해 주세요.")
    if not row.pop("accepting"):
        if new_request:
            raise HTTPException(
                409,
                "이 링크의 신규 접수가 중지됐습니다. 기존 신청은 확인 주소에서 조회할 수 있습니다.",
            )
        row["paused"] = True
    return Scope(conn, cfg, org, row.pop("key_id"), site, contract=policy), row


@router.get("/v1/tenant/home")
def tenant_home(request: Request, conn: Connection = Depends(connection, scope="function")):
    found = registered(request, conn)
    if not found:
        raise HTTPException(404, "기관 주소를 확인해 주세요.")
    org, policy = found
    entry = conn.execute("SELECT slug,name FROM organizations WHERE id=%s", (org,)).fetchone()
    sites = []
    if policy.has("member"):
        access = conn.execute(
            """SELECT coalesce(bool_or(signup_open),false) AS signup,
                      coalesce(bool_or(member_intake),false) AS intake
                FROM workplaces WHERE org_id=%s AND enabled AND deleted_at IS NULL""",
            (org,),
        ).fetchone()
        entry.update(
            signup=access["signup"],
            services=[
                *(["qr"] if policy.has("qr") else []),
                *(policy.kinds if policy.has("online") and access["intake"] else []),
                *(["clubs"] if policy.has("clubs") else []),
            ],
        )
    if policy.has("online"):
        rows = conn.execute(
            """SELECT w.id,w.name,w.location,p.key_id FROM workplaces w
            JOIN application_portals p ON (w.org_id,w.id)=(p.org_id,p.site_id)
            WHERE w.org_id=%s AND w.enabled AND w.deleted_at IS NULL AND p.enabled AND p.listed
            ORDER BY w.name,w.id""",
            (org,),
        )
        for row in rows:
            key = site_key(request.app.state.settings, org, row["id"], row["key_id"])
            sites.append(
                {
                    "name": row["name"],
                    "location": row["location"],
                    "key": key,
                    **({"id": row["id"]} if policy.portal() else {}),
                }
            )
    return {
        **entry,
        "sites": sites,
        **({"member": True} if policy.has("member") else {}),
        **policy.portal(),
        **branding.public_brand(conn, org),
    }


@router.get("/v1/admin/portals/{site_id}")
def read_portal(site_id: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require_any("online", "onsite")
    ctx.allow_site(site_id)
    site = ctx.workplace(site_id)
    row = ctx.conn.execute(
        "SELECT enabled,kiosk_enabled,key_id,listed,accepting FROM application_portals WHERE org_id=%s AND site_id=%s",
        (ctx.org, site_id),
    ).fetchone()
    active = bool(ctx.contract.has("online") and row and row["enabled"] and site["enabled"])
    key = (
        site_key(ctx.cfg, ctx.org, site_id, row["key_id"])
        if active and ctx.role != "auditor"
        else None
    )
    return {
        "enabled": active,
        "key": key,
        "listed": bool(active and row["listed"]),
        **({"paused": True} if active and not row["accepting"] else {}),
        "kiosk_enabled": bool(
            ctx.contract.has("onsite") and row and row["kiosk_enabled"] and site["enabled"]
        ),
    }


@router.put("/v1/admin/portals/{site_id}")
def change_portal(site_id: UUID, data: PortalChange, ctx: Admin = Depends(admin)):
    ctx.contract.require("online")
    ctx.allow_site(site_id)
    if not ctx.workplace(site_id, lock=True)["enabled"] and data.enabled:
        raise HTTPException(409, "비활성 사업장에서는 신청을 받을 수 없습니다")
    ctx.conn.execute(
        """INSERT INTO application_portals(org_id,site_id,enabled) VALUES (%s,%s,%s)
           ON CONFLICT(org_id,site_id) DO UPDATE SET enabled=EXCLUDED.enabled,
           key_id=EXCLUDED.key_id,listed=false,accepting=true,changed_at=now()""",
        (ctx.org, site_id, data.enabled),
    )
    ctx.audit("portal.issued" if data.enabled else "portal.closed", site_id, site_id)
    return read_portal(site_id, ctx)


@router.put("/v1/admin/portals/{site_id}/accepting")
def change_accepting(site_id: UUID, data: PortalChange, ctx: Admin = Depends(admin)):
    ctx.contract.require("online")
    ctx.allow_site(site_id)
    if not ctx.workplace(site_id, lock=True)["enabled"]:
        raise HTTPException(409, "비활성 사업장입니다.")
    row = ctx.conn.execute(
        """UPDATE application_portals SET accepting=%s,changed_at=now()
        WHERE org_id=%s AND site_id=%s AND enabled AND accepting<>%s RETURNING key_id""",
        (data.enabled, ctx.org, site_id, data.enabled),
    ).fetchone()
    if not row:
        raise HTTPException(409, "접수 상태가 바뀌었습니다. 신청 링크를 다시 확인해 주세요.")
    ctx.audit("portal.resumed" if data.enabled else "portal.paused", site_id, site_id)
    return read_portal(site_id, ctx)


@router.put("/v1/admin/portals/{site_id}/listing")
def change_listing(site_id: UUID, data: PortalChange, ctx: Admin = Depends(admin)):
    ctx.contract.require("online")
    ctx.allow_site(site_id)
    if not ctx.workplace(site_id, lock=True)["enabled"]:
        raise HTTPException(409, "비활성 사업장입니다.")
    result = ctx.conn.execute(
        """UPDATE application_portals SET listed=%s,changed_at=now()
           WHERE org_id=%s AND site_id=%s AND enabled""",
        (data.enabled, ctx.org, site_id),
    )
    if not result.rowcount:
        raise HTTPException(409, "웹 신청 링크를 먼저 발급해 주세요.")
    ctx.audit("portal.listed" if data.enabled else "portal.unlisted", site_id, site_id)
    return read_portal(site_id, ctx)


@router.put("/v1/admin/portals/{site_id}/kiosk")
def change_intake(site_id: UUID, data: PortalChange, ctx: Admin = Depends(admin)):
    ctx.contract.require("onsite")
    ctx.allow_site(site_id)
    if not ctx.workplace(site_id, lock=True)["enabled"] and data.enabled:
        raise HTTPException(409, "비활성 사업장에서는 신청을 받을 수 없습니다")
    ctx.conn.execute(
        """INSERT INTO application_portals(org_id,site_id,enabled,kiosk_enabled)
           VALUES (%s,%s,false,%s)
           ON CONFLICT(org_id,site_id) DO UPDATE SET kiosk_enabled=EXCLUDED.kiosk_enabled,
             changed_at=now()""",
        (ctx.org, site_id, data.enabled),
    )
    ctx.audit("portal.kiosk_opened" if data.enabled else "portal.kiosk_closed", site_id, site_id)
    return read_portal(site_id, ctx)


class Intake(Data):
    kind: Kind
    grant: Digest | None = Field(default=None, repr=False)
    after: UUID | None = None
    submission: Submission | None = None
    schedule: booking_rules.Schedule | None = None

    @model_validator(mode="after")
    def validate_action(self):
        if self.schedule and (self.after or self.submission or self.kind != self.schedule.kind):
            raise ValueError("대관 가능 시간 요청을 확인해 주세요.")
        if self.submission and (self.after or self.kind != self.submission.kind):
            raise ValueError("신청 종류를 확인해 주세요")
        return self


@router.post("/v1/device/apply", response_model=SignedReply)
def kiosk_intake(data: Intake, t: Terminal = Depends(terminal)):
    # Intake does not grant access. No face approval, booking redemption,
    # contact lookup, other site, or public portal secret is available here.
    t.contract.require("onsite", data.kind)
    if t.row["purpose"] not in ("attendance", "reservation"):
        raise HTTPException(403, "신청을 받을 수 없는 단말입니다")
    w = t.workplace_row
    info = t.conn.execute(
        """SELECT o.name AS organization FROM application_portals p
           JOIN organizations o ON o.id=p.org_id
           WHERE p.org_id=%s AND p.site_id=%s AND p.kiosk_enabled FOR SHARE OF p""",
        (t.org, t.site),
    ).fetchone()
    if t.row["intake_paused"] or not info or not w["enabled"] or w["deleted_at"]:
        return t.reply("closed")
    account = identity(t, data.grant) if data.grant else None
    if data.schedule:
        try:
            slots = booking_rules.schedule(
                t,
                t.site,
                data.schedule,
                source="kiosk",
                member=account["user_id"] if account else None,
            )
        except HTTPException as exc:
            if exc.status_code not in (404, 409, 422):
                raise
            return t.reply("rejected", reason=exc.detail)
        return t.reply("schedule", **slots)
    if data.submission:
        try:
            with t.conn.transaction():
                if (
                    account
                    and data.submission.contact.name
                    and data.submission.contact.name != account["name"]
                ):
                    raise HTTPException(422, "회원 본인 이름으로 신청해 주세요.")
                row = submit(
                    t,
                    t.site,
                    data.submission,
                    "kiosk",
                    member=account["user_id"] if account else None,
                )
                if account:
                    forget(t, data.grant)
        except HTTPException as exc:
            if exc.status_code not in (404, 409, 422, 429):
                raise
            return t.reply("rejected", reason=exc.detail)
        return t.reply("submitted", receipt=jsonable_encoder(row))
    # Keyset paging keeps each signed response under the native 128 KiB cap,
    # even with 80 multi-byte characters per name.
    rows = []
    upcoming = []
    form = None
    if data.kind == "visitor":
        upcoming = events(t, t.site, after=data.after, limit=6)
    else:
        form = site_form(t, t.site, data.kind)
        rows = t.conn.execute(
            """SELECT id,kind,name,units,photo FROM resources WHERE org_id=%s AND site_id=%s
            AND kind=%s AND enabled AND (%s::uuid IS NULL OR id>%s) ORDER BY id LIMIT 73""",
            (t.org, t.site, data.kind, data.after, data.after),
        ).fetchall()
    booking_rules.describe(t, t.site, rows)
    rentals.describe(t, t.site, rows)
    page_size = 20 if any("rental" in row for row in rows) else 72
    while page_size > 1 and len(canonical(jsonable_encoder(rows[:page_size]))) > 86000:
        page_size //= 2
    return t.reply(
        "catalog",
        name=w["name"],
        organization=info["organization"],
        kind=data.kind,
        consent=VERSION,
        retention_days=KEEP // DAY,
        resources=jsonable_encoder(rows[:page_size]),
        form=form,
        events=jsonable_encoder(upcoming[:5]),
        more=len(rows) > page_size or len(upcoming) > 5,
    )


def resource_lock(ctx: Scope, site: UUID, resource: UUID):
    return needed(
        ctx.conn.execute(
            """SELECT id,name,units,enabled,kind,archived,photo,center_category,center_max_hours,center_program FROM resources
           WHERE org_id=%s AND site_id=%s AND id=%s FOR UPDATE""",
            (ctx.org, site, resource),
        ).fetchone()
    )


@router.get("/v1/admin/resources")
def resources(
    site_id: UUID | None = None, include_archived: bool = False, ctx: Admin = Depends(admin)
):
    ctx.contract.require_any("item", "room")
    site = ctx.allow_site(site_id)
    rows = ctx.conn.execute(
        """SELECT r.id,r.name,r.kind,r.units,r.enabled,r.archived,r.photo,r.site_id,w.name AS site_name,
           r.center_category,r.center_max_hours,r.center_program,
             coalesce((SELECT sum(CASE WHEN a.kind='room' AND a.conditions->>'center'='true' THEN (SELECT count(*) FROM center_participants p WHERE (p.org_id,p.site_id,p.application_id)=(a.org_id,a.site_id,a.id) AND p.actual) WHEN a.linked_id=r.id THEN coalesce((a.rental->>'linked_count')::int,1)-a.linked_settled ELSE a.quantity-a.settled END) FROM applications a
                 WHERE (a.org_id,a.site_id)=(r.org_id,r.site_id) AND r.id IN(a.resource_id,a.linked_id)
                 AND a.state='in_use'),0) AS in_use,
             coalesce((SELECT sum(CASE WHEN a.linked_id=r.id THEN a.linked_damaged ELSE a.damaged END)
                FROM applications a WHERE (a.org_id,a.site_id)=(r.org_id,r.site_id) AND r.id IN(a.resource_id,a.linked_id)
                  AND a.damaged+a.missing+a.linked_damaged+a.linked_missing>0),0) AS damaged,
             coalesce((SELECT sum(CASE WHEN a.linked_id=r.id THEN a.linked_missing ELSE a.missing END)
                FROM applications a WHERE (a.org_id,a.site_id)=(r.org_id,r.site_id) AND r.id IN(a.resource_id,a.linked_id)
                  AND a.damaged+a.missing+a.linked_damaged+a.linked_missing>0),0) AS missing
             FROM resources r JOIN workplaces w ON (w.org_id,w.id)=(r.org_id,r.site_id)
             WHERE r.org_id=%s AND (%s::uuid IS NULL OR r.site_id=%s) AND w.deleted_at IS NULL
             AND r.kind=ANY(%s) AND (%s OR NOT r.archived) ORDER BY w.name,r.kind,r.name,r.id""",
        (ctx.org, site, site, ctx.contract.kinds, include_archived),
    ).fetchall()
    for row in rows:
        if ctx.contract.has("facility_visit") and row["kind"] == "room":
            row["center"] = {
                "category": center_spaces.category(row),
                "max_hours": center_spaces.max_hours(row),
            }
            if row["center_program"]:
                row["center"]["program"] = row["center_program"]
        row.pop("center_category")
        row.pop("center_max_hours")
        row.pop("center_program")
    return rows


@router.post("/v1/admin/resources", status_code=201)
def create_resource(data: Resource, ctx: Admin = Depends(admin)):
    ctx.contract.require(data.kind)
    ctx.allow_site(data.site_id)
    active_site(ctx, data.site_id)
    category, hours = center_spaces.space_values(ctx, data.kind, data.center)
    row = ctx.conn.execute(
        """INSERT INTO resources(org_id,site_id,kind,name,units,enabled,photo,center_category,center_max_hours,center_program)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (
            ctx.org,
            data.site_id,
            data.kind,
            data.name,
            data.units,
            data.enabled,
            data.photo,
            category,
            hours,
            data.center.program if data.center else None,
        ),
    ).fetchone()
    ctx.audit("resource.created", row["id"], data.site_id)
    return row


def ensure_idle(ctx: Scope, site: UUID, resource: UUID):
    if ctx.conn.execute(
        """SELECT 1 FROM applications WHERE org_id=%s AND site_id=%s
           AND damaged+missing+linked_damaged+linked_missing>0
           AND ((resource_id=%s AND damaged+missing>0) OR (linked_id=%s AND linked_damaged+linked_missing>0)) LIMIT 1""",
        (ctx.org, site, resource, resource),
    ).fetchone():
        raise HTTPException(409, "점검·분실 수량을 먼저 확인해 주세요.")
    if ctx.conn.execute(
        """SELECT 1 FROM applications WHERE org_id=%s AND site_id=%s AND %s IN(resource_id,linked_id)
             AND (state='in_use' OR (state IN ('pending','approved') AND coalesce(deadline,pickup_until,ends)>%s)) LIMIT 1""",
        (ctx.org, site, resource, epoch()),
    ).fetchone():
        raise HTTPException(409, "진행 중인 신청을 먼저 처리해 주세요")


@router.put("/v1/admin/resources/{resource_id}/status")
def change_resource(resource_id: UUID, data: ResourceChange, ctx: Admin = Depends(admin)):
    ctx.contract.require_any("item", "room")
    ctx.allow_site(data.site_id)
    active_site(ctx, data.site_id)
    old = resource_lock(ctx, data.site_id, resource_id)
    ctx.contract.require(old["kind"])
    action = data.action
    if old["archived"] != (action == "restore"):
        raise HTTPException(409, "목록을 새로고침하고 다시 시도해 주세요")
    if action == "archive" or (
        action == "pause" and old["kind"] == "room" and ctx.contract.has("facility_visit")
    ):
        ensure_idle(ctx, data.site_id, resource_id)
    # Restoring is deliberately separate from reopening the public listing.
    ctx.conn.execute(
        """UPDATE resources SET archived=%s,enabled=%s
           WHERE org_id=%s AND site_id=%s AND id=%s""",
        (action == "archive", action == "resume", ctx.org, data.site_id, resource_id),
    )
    ctx.audit("resource." + action, resource_id, data.site_id)
    return {"id": resource_id}


@router.put("/v1/admin/resources/{resource_id}")
def update_resource(resource_id: UUID, data: Resource, ctx: Admin = Depends(admin)):
    ctx.contract.require(data.kind)
    ctx.allow_site(data.site_id)
    active_site(ctx, data.site_id)
    old = resource_lock(ctx, data.site_id, resource_id)
    ctx.contract.require(old["kind"])
    if old["archived"]:
        raise HTTPException(409, "보관 중인 장소·물품은 복구한 뒤 수정해 주세요")
    if old["kind"] != data.kind:
        raise HTTPException(409, "등록된 자원의 종류는 변경할 수 없습니다")
    category, hours = center_spaces.space_values(ctx, data.kind, data.center)
    if data.center and old["enabled"] and not data.enabled:
        ensure_idle(ctx, data.site_id, resource_id)
    if (
        data.center
        and hours < center_spaces.max_hours(old)
        and ctx.conn.execute(
            """SELECT 1 FROM applications WHERE org_id=%s AND site_id=%s AND resource_id=%s
           AND ends-starts>%s AND (state='in_use' OR (state='approved' AND coalesce(deadline,ends)>%s)) LIMIT 1""",
            (ctx.org, data.site_id, resource_id, hours * 3600, epoch()),
        ).fetchone()
    ):
        raise HTTPException(409, "이용시간이 더 긴 기존 예약이나 이용 내역을 먼저 확인해 주세요.")
    if old["units"] > data.units and not data.center:
        ensure_idle(ctx, data.site_id, resource_id)
        if old["kind"] == "room":
            room_controls = booking_rules.rules_at(ctx, data.site_id, resource_id)["settings"]
            if room_controls:
                booking_rules.Rules.model_validate(room_controls).conditions.validate_asset(
                    data.units
                )
        if old["kind"] == "item":
            rules = rentals.stored(ctx, data.site_id, resource_id)["settings"]
            if rules:
                rentals.Rules.model_validate(rules).conditions.validate_asset(data.units)
            if rules and rules["max_quantity"] > data.units:
                raise HTTPException(409, "보유 수량에 맞게 물품별 대여 한도를 먼저 낮춰 주세요.")
    photo = data.photo if "photo" in data.model_fields_set else old["photo"]
    ctx.conn.execute(
        """UPDATE resources SET name=%s,units=%s,enabled=%s,photo=%s,center_category=%s,center_max_hours=%s,center_program=%s
           WHERE org_id=%s AND site_id=%s AND id=%s""",
        (
            data.name,
            data.units,
            data.enabled,
            photo,
            category,
            hours,
            data.center.program if data.center else old["center_program"],
            ctx.org,
            data.site_id,
            resource_id,
        ),
    )
    ctx.audit("resource.updated", resource_id, data.site_id)
    return {"id": resource_id}


@router.post("/v1/apply/catalog")
def catalog(
    link: Portal, request: Request, conn: Connection = Depends(connection, scope="function")
):
    ctx, info = open_portal(request, conn, link)
    return {**info, **available(ctx), **branding.public_brand(conn, ctx.org)}


class PublicSchedule(Portal, booking_rules.Schedule):
    pass


@router.post("/v1/apply/slots")
def public_slots(
    data: PublicSchedule, request: Request, conn: Connection = Depends(connection, scope="function")
):
    ctx, _ = open_portal(request, conn, data, new_request=True)
    return booking_rules.schedule(ctx, ctx.site, data)


def available(ctx: Scope):
    rows = ctx.conn.execute(
        """SELECT id,kind,name,units,photo,center_category,center_max_hours FROM resources
           WHERE org_id=%s AND site_id=%s AND enabled AND NOT archived ORDER BY kind,name,id""",
        (ctx.org, ctx.site),
    ).fetchall()
    booking_rules.describe(ctx, ctx.site, rows)
    rentals.describe(ctx, ctx.site, rows)
    for row in rows:
        row.pop("center_category")
        row.pop("center_max_hours")
    return {
        **ctx.contract.portal(),
        "kinds": ctx.contract.kinds,
        "resources": [r for r in rows if ctx.contract.has(r["kind"])],
        "events": events(ctx, ctx.site) if ctx.contract.has("visitor") else [],
        "forms": {k: site_form(ctx, ctx.site, k) for k in ("room", "item") if ctx.contract.has(k)},
        "consent": VERSION,
        "retention_days": KEEP // DAY,
    }


def contact_cipher(cfg: Settings, org: UUID, site: UUID) -> AESGCM:
    return AESGCM(cfg.derive(f"application-contact/v1/{org}/{site}"))


def contact_aad(org: UUID, site: UUID, ref: UUID, kind: str) -> bytes:
    return canonical([VERSION, str(org), str(site), str(ref), kind])


def read_contact(ctx: Admin, row: dict, now: int):
    if ctx.role == "auditor":
        return None
    return stored_contact(ctx, row, now)


def seal_contact(ctx: Scope, site: UUID, ref: UUID, kind: str, contact: dict) -> bytes:
    nonce = os.urandom(12)
    aad = contact_aad(ctx.org, site, ref, kind)
    return nonce + contact_cipher(ctx.cfg, ctx.org, site).encrypt(nonce, canonical(contact), aad)


def stored_contact(ctx: Scope, row: dict, now: int):
    box = row["contact_box"]
    if not box or row["ends"] + KEEP <= now:
        return None
    site = row["site_id"]
    aad = contact_aad(ctx.org, site, row["id"], row["kind"])
    return json.loads(contact_cipher(ctx.cfg, ctx.org, site).decrypt(box[:12], box[12:], aad))


def status(row: dict, now: int) -> State:
    if row.get("event_id") and row["state"] == "pending":
        return "waiting" if row["ends"] > now else "expired"
    if row["state"] in ("pending", "approved") and row.get("deadline") and now >= row["deadline"]:
        return "expired"
    if row["state"] == "approved" and row.get("pickup_until") and now >= row["pickup_until"]:
        return "expired"
    if not row["event_id"] and row["state"] in ("pending", "approved") and row["ends"] <= now:
        return "expired"
    return row["state"]


def summary(row: dict, now: int, ctx: Scope | None = None) -> dict:
    fields = (
        "id",
        "kind",
        "resource_name",
        "event_id",
        "event_name",
        "event_location",
        "quantity",
        "starts",
        "ends",
        "started_at",
        "finished_at",
        "submitted_at",
        "updated_at",
    )
    result = {**{key: row[key] for key in fields}, "state": status(row, now)}
    if row["kind"] == "item" and result["state"] in ("in_use", "completed"):
        result["returns"] = rental_returns.snapshot(row)
    if result["state"] == "declined":
        result["decision"] = DECLINE_REASONS[row.get("decline_reason") or "contact"]
    if row.get("promoted_at") and result["state"] == "approved":
        result["promoted_at"] = row["promoted_at"]
    if row.get("changes") or row.get("extensions"):
        result["calendar_revision"] = max(1, row.get("version", 1) - 1)
    if result["state"] == "waiting" and ctx:
        result["position"] = event_queue.position(ctx, row)
    if row.get("resource_id"):
        result.update(resource_plan.public_details(row, now, result["state"]))
    if row.get("rental"):
        result.update(rental=row["rental"], pickup_until=row["pickup_until"])
    if row.get("cancel_until") is not None:
        result["cancel_until"] = row["cancel_until"]
    return result


def receipt_hash(ctx: Scope, site: UUID, nonce: str):
    return ctx.cfg.mac("application-receipt", ctx.org.bytes + site.bytes + bytes.fromhex(nonce))


def public_limit(ctx: Scope, site: UUID):
    # Scope the quota to each published link. Do not rely on client IP headers.
    bucket = ctx.cfg.mac("application-rate", site.bytes + ctx.actor.bytes)
    count = ctx.conn.execute(
        """INSERT INTO login_limits(org_id,bucket,attempts,reset_at)
            VALUES (%s,%s,1,now()+interval '1 minute')
            ON CONFLICT(org_id,bucket) DO UPDATE SET
              attempts=CASE WHEN login_limits.reset_at<=now() THEN 1 ELSE login_limits.attempts+1 END,
              reset_at=CASE WHEN login_limits.reset_at<=now() THEN EXCLUDED.reset_at ELSE login_limits.reset_at END
            RETURNING attempts""",
        (ctx.org, bucket),
    ).fetchone()["attempts"]
    if count > 60:
        raise HTTPException(429, "신청이 많습니다. 잠시 후 다시 시도해 주세요.")


def submit(
    ctx: Scope,
    site: UUID,
    data: Submission,
    source: Literal["public", "admin", "kiosk", "member"],
    *,
    member: UUID | None = None,
    walk_in: bool = False,
    walk_until: int | None = None,
):
    ctx.contract.require(data.kind)
    center_room = ctx.contract.has("facility_visit") and data.kind == "room"
    if center_room:
        if source != "member" or not member:
            raise HTTPException(
                403, "가입이 확정된 대표자 본인만 회원 화면에서 예약할 수 있습니다."
            )
        if not data.party or data.quantity != len(data.party.companions) + 1:
            raise HTTPException(422, "대표자와 실제 동반 회원을 확인해 주세요.")
    elif data.party:
        raise HTTPException(422, "이 신청에서는 동반 회원을 입력하지 않습니다.")
    digest = receipt_hash(ctx, site, data.nonce)
    body = data.model_dump(mode="json", exclude={"key"})
    # A replay of a request from before the form migration must keep its hash.
    for key in ("agreement", "linked_agreement", "member_id", "wait", "party", "roster"):
        if not body.get(key):
            body.pop(key, None)
    if walk_in:
        if data.kind != "room" or source != "kiosk":
            raise HTTPException(422, "현장 대관을 확인해 주세요.")
        body["walk_in"] = True
        if walk_until is not None:
            body["walk_until"] = walk_until
        body["ends"] = data.ends - data.starts
        body["starts"] = 0
    if member:
        body["member"] = str(member)
    if not data.rental:
        body.pop("rental")
    if not data.event_id:
        body.pop("event_id")
    if not data.form.answers and data.form.revision == 0:
        body.pop("form")
    request_hash = ctx.cfg.mac("application-body", canonical(body))
    ctx.conn.execute(
        "SELECT pg_advisory_xact_lock(%s)", (int.from_bytes(digest[:8], "big", signed=True),)
    )
    previous = ctx.conn.execute(
        "SELECT * FROM applications WHERE org_id=%s AND site_id=%s AND receipt_hash=%s",
        (ctx.org, site, digest),
    ).fetchone()
    now = epoch()
    if previous:
        if (
            previous["source"] != source
            or (source == "kiosk" and previous["intake_device_id"] != ctx.actor)
            or not hmac.compare_digest(previous["request_hash"], request_hash)
        ):
            raise HTTPException(409, "다른 내용으로 접수된 신청입니다. 새 신청을 시작해 주세요.")
        return summary(previous, now, ctx)
    if (not data.rental or data.starts) and (
        data.ends <= now
        or (not data.event_id and data.starts < now - 300)
        or data.starts > now + 365 * DAY
    ):
        raise HTTPException(422, "지금부터 1년 이내의 이용 일시를 선택해 주세요")
    if data.kind in ("room", "item") and data.starts > now + ctx.contract.advance_days * DAY:
        raise HTTPException(
            422, f"이 기관에서는 {ctx.contract.advance_days}일 전부터 신청할 수 있습니다."
        )
    if source in ("public", "kiosk", "member"):
        public_limit(ctx, site)
    participants = []
    resource_name = None
    conditions = deadline = None
    rental = pickup_until = linked_id = started_at = None
    starts, ends = data.starts, data.ends
    cancel_until = None
    automatic = bool(data.event_id)
    queued = False
    event_name = event_location = None
    contact = data.contact.model_dump()
    form = {}
    answers = []
    if data.event_id:
        event = event_for_update(ctx, site, data.event_id)
        if not event["enabled"] or (data.starts, data.ends) != (event["starts"], event["ends"]):
            raise HTTPException(409, "행사 일정과 접수 상태를 다시 확인해 주세요.")
        queued = event_queue.enqueue(ctx, site, event, member, data.wait)
        automatic = not queued
        event_name, event_location = event["name"], event["location"]
        if not ctx.contract.has("forms"):
            event["fields"] = []
        form = published(event)
        answers = check_answers(form, data.form)
    elif data.resource_id:
        form = site_form(ctx, site, data.kind)
        if (form["revision"] or not ctx.contract.has("forms")) and (
            data.contact.affiliation or data.contact.purpose
        ):
            raise HTTPException(422, "현재 양식에 있는 항목만 입력해 주세요.")
        answers = check_answers(form, data.form)
        linked = None
        if data.kind == "item":
            linked_id = data.rental.linked_id if data.rental else None
            resource, linked = rentals.lock_items(ctx, site, data.resource_id, linked_id)
        else:
            resource = resource_lock(ctx, site, data.resource_id)
        now = epoch()
        if center_room:
            if starts < now:
                raise HTTPException(422, "이미 지난 시간은 예약할 수 없습니다.")
            participants = center_spaces.by_numbers(ctx, site, now, member, data.party)
            center_spaces.check_period(ctx, site, participants, starts, ends, now)
        decision = resource_plan.evaluate(
            ctx,
            site,
            resource,
            source=source,
            member=member,
            quantity=1 if center_room else data.quantity,
            starts=starts,
            ends=ends,
            loan=data.rental,
            linked=linked,
            answers=answers,
            consent=data.agreement,
            linked_consent=data.linked_agreement,
            walk_in=walk_in,
            boundary=walk_until is not None,
            expected_end=walk_until,
            roster=data.roster,
            now=now,
        )
        rental, pickup_until, started_at = decision.rental, decision.pickup, decision.started
        starts, ends, automatic = decision.starts, decision.ends, decision.approved
        cancel_until, conditions, deadline = decision.cancel, decision.snapshot, decision.deadline
        if data.roster:
            contact["companions"] = room_members.answers(data.roster, decision.companions or {})
            contact["party_notice"] = room_party.NOTICE
        if center_room:
            if not automatic or not conditions:
                raise HTTPException(409, "센터 공통 규정을 확인해 주세요.")
            conditions.update(
                center=True,
                category=center_spaces.category(resource),
                early_minutes=ctx.contract.operations.early_minutes,
                party_limit=ctx.contract.operations.party_limit
                if ctx.contract.has("facility_party")
                else 1,
            )
        resource_name = resource["name"]
    else:
        # An old receipt stays readable after switching to events. Only a
        # previously unconfigured site can accept a legacy appointment.
        if (
            data.form.revision
            or data.form.answers
            or ctx.conn.execute(
                "SELECT 1 FROM events WHERE org_id=%s AND site_id=%s LIMIT 1", (ctx.org, site)
            ).fetchone()
        ):
            raise HTTPException(422, "신청할 행사를 선택해 주세요.")
    for key, label in (("name", "이름"), ("phone", "연락처")):
        rule = form.get(key + "_rule", "required")
        if rule == "required" and not contact[key]:
            raise HTTPException(422, label + " 항목을 입력해 주세요.")
        if rule == "hidden" and contact[key]:
            raise HTTPException(422, label + " 항목을 받지 않는 양식입니다.")
        if not contact[key]:
            contact.pop(key)
    if answers:
        contact["answers"] = answers
    ref = uuid4()
    box = seal_contact(ctx, site, ref, data.kind, contact)
    row = ctx.conn.execute(
        """INSERT INTO applications(org_id,site_id,id,kind,resource_id,resource_name,starts,ends,
            quantity,state,source,receipt_hash,request_hash,contact_box,consent_version,submitted_at,updated_at,intake_device_id,
            event_id,event_name,event_location,cancel_until,rental,linked_id,pickup_until,started_at,member_user,conditions,deadline,queued_at)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,CASE WHEN %s THEN clock_timestamp() END) RETURNING *""",
        (
            ctx.org,
            site,
            ref,
            data.kind,
            data.resource_id,
            resource_name,
            starts,
            ends,
            data.quantity,
            "in_use" if started_at else "approved" if automatic else "pending",
            source,
            digest,
            request_hash,
            box,
            data.consent,
            now,
            now,
            ctx.actor if source == "kiosk" else None,
            data.event_id,
            event_name,
            event_location,
            cancel_until,
            Jsonb(rental) if rental else None,
            linked_id,
            pickup_until,
            started_at,
            member,
            Jsonb(conditions) if conditions else None,
            deadline,
            queued,
        ),
    ).fetchone()
    if center_room:
        center_spaces.record(ctx, site, ref, participants)
    elif data.roster and decision.companions:
        room_members.record(
            ctx,
            site,
            ref,
            decision.companions,
            room_party.Policy.model_validate(conditions["roster"]),
        )
    ctx.audit(
        {
            "public": "application.received",
            "admin": "application.created",
            "kiosk": "application.kiosk",
            "member": "application.member",
        }[source],
        ref,
        site,
    )
    return summary(row, now, ctx)


@router.post("/v1/apply/submit", status_code=201)
def external_request(
    data: VisitorApplication,
    request: Request,
    conn: Connection = Depends(connection, scope="function"),
):
    ctx, _ = open_portal(request, conn, data, new_request=True)
    return submit(ctx, ctx.site, data, "public")


@router.get("/v1/admin/intake/{site}")
def intake(site: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require_any(*KINDS)
    ctx.allow_site(site)
    active_site(ctx, site)
    return available(Scope(ctx.conn, ctx.cfg, ctx.org, ctx.actor, site, contract=ctx.contract))


@router.post("/v1/admin/applications", status_code=201)
def staff_request(data: StaffApplication, ctx: Admin = Depends(admin)):
    ctx.allow_site(data.site_id)
    active_site(ctx, data.site_id)
    if data.member_id:
        if data.kind == "visitor":
            raise HTTPException(422, "대관 및 대여 신청에서 회원을 지정할 수 있습니다.")
        ctx.contract.require("people")
        now = epoch()
        person = resource_policy.member_info(ctx, data.site_id, data.member_id, now, now)
        if data.contact.name and data.contact.name != person["name"]:
            raise HTTPException(422, "선택한 회원의 이름과 신청자 이름이 일치하지 않습니다.")
    return submit(ctx, data.site_id, data, "admin", member=data.member_id)


def receipt_row(ctx: Scope, data: Receipt, *, lock=False):
    sql = """SELECT * FROM applications WHERE org_id=%s AND site_id=%s
       AND receipt_hash=%s AND source='public'"""
    if lock:
        sql += " FOR UPDATE"
    row = needed(
        ctx.conn.execute(
            sql, (ctx.org, ctx.site, receipt_hash(ctx, ctx.site, data.nonce))
        ).fetchone()
    )
    ctx.contract.require(row["kind"])
    return row


@router.post("/v1/apply/receipt")
def receipt(
    data: Receipt, request: Request, conn: Connection = Depends(connection, scope="function")
):
    ctx, _ = open_portal(request, conn, data)
    return summary(receipt_row(ctx, data), epoch(), ctx)


@router.post("/v1/apply/cancel")
def withdraw(
    data: Receipt, request: Request, conn: Connection = Depends(connection, scope="function")
):
    ctx, _ = open_portal(request, conn, data)
    row = receipt_row(ctx, data, lock=True)
    if status(row, epoch()) == "canceled":
        return summary(row, epoch())
    return transition(ctx, row, "cancel", public=True)


TRANSITIONS = {
    "approve": ({"pending"}, "approved"),
    "decline": ({"pending"}, "declined"),
    "cancel": ({"pending", "approved", "waiting"}, "canceled"),
    "start": ({"approved"}, "in_use"),
    "finish": ({"in_use"}, "completed"),
    "attend": ({"approved"}, "completed"),
}


def transition(
    ctx: Scope, row: dict, action: str, *, public=False, reason: DeclineReason | None = None
):
    ctx.contract.require(row["kind"])
    site = row["site_id"]
    if row["kind"] == "room" and ((row.get("conditions") or {}).get("center")):
        if action != "cancel":
            raise HTTPException(
                409,
                "공간은 별도 심사 없이 확정됩니다. 시설 이용 화면에서 실제 방문과 종료를 확인하세요.",
            )
    expected, target = TRANSITIONS[action]
    resource = linked = None
    if action in ("approve", "start") and row["resource_id"]:
        if row.get("linked_id"):
            resource, linked = rentals.lock_items(ctx, site, row["resource_id"], row["linked_id"])
        else:
            resource = resource_lock(ctx, site, row["resource_id"])
    now = epoch()
    if row["event_id"]:
        if action not in ("attend", "cancel") or (action == "cancel" and now >= row["ends"]):
            raise HTTPException(409, "행사 신청에 적용할 수 없는 처리입니다.")
        if action == "attend" and not (row["starts"] <= now < row["ends"] + KEEP):
            raise HTTPException(409, "행사 시작 후 참석을 확인할 수 있습니다.")
    elif action == "attend":
        raise HTTPException(409, "행사 신청을 선택해 주세요.")
    if status(row, now) not in expected:
        raise HTTPException(409, "이미 처리되었거나 이용 기한이 만료된 신청입니다")
    if (
        public
        and action == "cancel"
        and row.get("cancel_until") is not None
        and now >= row["cancel_until"]
    ):
        raise HTTPException(409, "취소 마감 시간이 지났습니다. 담당자에게 문의해 주세요.")
    snapshot = row.get("conditions") or {}
    rules = resource_plan.controls(snapshot)
    if public and action == "cancel" and not rules.allow_cancel:
        raise HTTPException(409, "신청자 취소가 제한됩니다. 담당자에게 문의해 주세요.")
    if public and (
        (action == "start" and not rules.self_start)
        or (action == "finish" and not rules.self_finish)
    ):
        raise HTTPException(409, "담당자에게 처리를 요청해 주세요.")
    if action == "finish" and row["kind"] == "item":
        return summary(rental_returns.record(ctx, row, now, public=public), now)
    if action == "start" and row["starts"] - rules.arrive_before * 60 > now:
        raise HTTPException(409, "이용 시작 시각이 되지 않았습니다")
    starts, ends = row["starts"], row["ends"]
    pickup, deadline = row.get("pickup_until"), row.get("deadline")
    if action == "approve":
        deadline = resource_plan.arrival(snapshot, starts, ends) if row["kind"] == "room" else None
    if (
        action in ("start", "approve")
        and row.get("rental")
        and row["rental"].get("mode", "instant") == "instant"
    ):
        if action == "approve":
            starts = now
            pickup = now + row["rental"]["pickup_minutes"] * 60
        ends = (pickup if action == "approve" else now) + row["rental"]["duration_minutes"] * 60
    if resource:
        if snapshot.get("verified") and not row.get("member_user"):
            raise HTTPException(409, "기존 신청의 회원 자격을 확인할 수 없습니다.")
        if row.get("member_user") and snapshot:
            resource_policy.member_lock(ctx, site, row["member_user"])
            member = resource_policy.member_info(
                ctx, site, row["member_user"], now, ends if rules.require_valid_until_end else now
            )
            for asset, count, controls in (
                (resource, row["quantity"], rules),
                (
                    linked,
                    snapshot.get("linked_count", 1),
                    resource_plan.controls(snapshot.get("linked")),
                ),
            ):
                if not asset:
                    continue
                if controls.groups and member["affiliation"] not in controls.groups:
                    raise HTTPException(409, "신청 당시의 회원 소속 조건을 확인해 주세요.")
                used_end = (
                    starts + row["rental"]["duration_minutes"] * 60 if row["rental"] else ends
                )
                resource_policy.check_quota(
                    ctx,
                    site,
                    asset,
                    row["member_user"],
                    controls.quota,
                    count,
                    starts,
                    used_end,
                    now,
                    row["id"],
                    combined_units=row["quantity"] + snapshot.get("linked_count", 0),
                    reserved_end=ends,
                )
        if linked:
            check_capacity(
                ctx,
                site,
                linked,
                "item",
                snapshot.get("linked_count", 1),
                max(starts, now),
                ends,
                now,
                row["id"],
                controls=resource_plan.controls(snapshot.get("linked")),
            )
        check_capacity(
            ctx,
            site,
            resource,
            row["kind"],
            row["quantity"],
            max(starts, now),
            ends,
            now,
            row["id"],
            controls=rules,
        )
    release = (
        resource_plan.cancellation_window(row, rules, now, public) if action == "cancel" else {}
    )
    updated = ctx.conn.execute(
        """UPDATE applications SET state=%s,updated_at=%s,ends=%s,starts=%s,pickup_until=%s,deadline=%s,version=version+1,
           decline_reason=%s,
           conditions=CASE WHEN %s THEN conditions || %s ELSE conditions END,
           started_at=CASE WHEN %s THEN %s ELSE started_at END,
           finished_at=CASE WHEN %s THEN %s ELSE finished_at END,
           contact_box=CASE WHEN %s THEN NULL ELSE contact_box END
           WHERE org_id=%s AND site_id=%s AND id=%s RETURNING *""",
        (
            target,
            now,
            ends,
            starts,
            pickup,
            deadline,
            (reason or "contact") if action == "decline" else None,
            bool(release),
            Jsonb(release),
            action in ("start", "attend"),
            now,
            action in ("finish", "attend"),
            now,
            target in ("declined", "canceled"),
            ctx.org,
            site,
            row["id"],
        ),
    ).fetchone()
    if action == "cancel" and row["event_id"] and row["state"] == "approved":
        event_queue.promote(ctx, site, row["event_id"], now)
    audit = "application.withdrawn" if action == "cancel" else "application.self_" + target
    ctx.audit(audit if public else "application." + target, row["id"], site)
    return summary(updated, now)


@router.post("/v1/admin/applications/{site_id}/{ref}/action")
def handle(site_id: UUID, ref: UUID, data: Change, ctx: Admin = Depends(admin)):
    ctx.contract.require_any(*KINDS)
    ctx.allow_site(site_id)
    if data.action in ("approve", "start", "attend"):
        active_site(ctx, site_id)
    row = needed(
        ctx.conn.execute(
            "SELECT * FROM applications WHERE org_id=%s AND site_id=%s AND id=%s FOR UPDATE",
            (ctx.org, site_id, ref),
        ).fetchone()
    )
    ctx.contract.require(row["kind"])
    if data.version is not None and data.version != row["version"]:
        raise HTTPException(
            409, "이 신청을 다른 사람이 변경했습니다. 현재 내역을 다시 확인해 주세요."
        )
    return transition(ctx, row, data.action, reason=data.reason)


@router.get("/v1/admin/applications/{site_id}/{ref}/companions.xlsx")
def companion_sheet(site_id: UUID, ref: UUID, ctx: Admin = Depends(admin)):
    sheets.require(ctx)
    ctx.contract.require("room", "room_rules")
    ctx.allow_site(site_id)
    active_site(ctx, site_id)
    row = needed(
        ctx.conn.execute(
            """SELECT org_id,site_id,id,kind,resource_name,starts,ends,contact_box
       FROM applications WHERE org_id=%s AND site_id=%s AND id=%s AND kind='room'""",
            (ctx.org, site_id, ref),
        ).fetchone()
    )
    contact = needed(read_contact(ctx, row, epoch()))
    roster = needed(contact.get("companions"))
    records = [
        {
            "place": row["resource_name"],
            "starts": row["starts"],
            "ends": row["ends"],
            "position": i,
            "role": room_party.ROLES[item["role"]],
            "method": "회원 확인" if item["member"] else "간편 입력",
            "name": item.get("name"),
            "band": room_party.BANDS.get(item.get("band")),
            "phone": item.get("phone"),
        }
        for i, item in enumerate(roster, 1)
    ]
    output = sheets.table("room_companions", records)
    ctx.audit("excel.room_companions", ref, site_id)
    return output


@router.post("/v1/admin/applications/{site_id}/{ref}/contact")
def reveal_contact(site_id: UUID, ref: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require_any(*KINDS)
    ctx.allow_site(site_id)
    row = needed(
        ctx.conn.execute(
            "SELECT * FROM applications WHERE org_id=%s AND site_id=%s AND id=%s",
            (ctx.org, site_id, ref),
        ).fetchone()
    )
    ctx.contract.require(row["kind"])
    contact = needed(read_contact(ctx, row, epoch()))
    if not ctx.contract.has("forms"):
        contact.pop("answers", None)
    ctx.audit("application.contact", ref, site_id)
    return contact


@router.get("/v1/admin/applications")
def list_requests(
    site_id: UUID | None = None,
    ref: UUID | None = None,
    legacy: bool = False,
    kind: Kind | None = None,
    state: State | None = None,
    resource_id: UUID | None = None,
    event_id: UUID | None = None,
    starts: int | None = Query(None, ge=0, le=253402268399),
    ends: int | None = Query(None, ge=0, le=253402268399),
    limit: int = Query(25, ge=1, le=100),
    offset: int = Query(0, ge=0, le=1000000),
    ctx: Admin = Depends(admin),
    excel: bool = False,
    reminders: bool = False,
    unavailable: bool = False,
):
    if excel:
        sheets.require(ctx)
        limit, offset = sheets.FETCH_ROWS, 0
    ctx.contract.require_any(*KINDS)
    if kind:
        ctx.contract.require(kind)
    if event_id:
        ctx.contract.require("visitor")
    site = ctx.allow_site(site_id)
    now = epoch()
    filters = ["a.org_id=%s", "w.deleted_at IS NULL", "a.kind=ANY(%s)"]
    args = [ctx.org, ctx.contract.kinds]
    if unavailable:
        ctx.contract.require("item")
        filters.append("a.kind='item' AND a.damaged+a.missing+a.linked_damaged+a.linked_missing>0")
    if reminders:
        ctx.contract.require("visitor")
        filters.append("""a.event_id IS NOT NULL AND a.state='approved' AND a.promoted_at IS NOT NULL
            AND a.promotion_seen_at IS NULL AND a.promotion_checked_at IS NULL AND a.ends>%s""")
        args.append(now)
    if legacy:
        ctx.contract.require("facility_visit")
        filters.append("a.kind='room' AND (a.conditions->>'center') IS DISTINCT FROM 'true'")
    for clause, value in (
        ("a.site_id=%s", site),
        ("a.kind=%s", kind),
        ("a.id=%s", ref),
        ("%s IN(a.resource_id,a.linked_id)", resource_id),
        ("a.event_id=%s", event_id),
        ("a.ends>%s", starts),
        ("a.starts<%s", ends),
    ):
        if value is not None:
            filters.append(clause)
            args.append(value)
    if state == "expired":
        filters.append(
            "((a.event_id IS NULL AND a.state IN ('pending','approved')) OR (a.event_id IS NOT NULL AND a.state='pending')) AND coalesce(a.deadline,a.pickup_until,a.ends)<=%s"
        )
        args.append(now)
    elif state == "waiting":
        filters.append("a.event_id IS NOT NULL AND a.state='pending' AND a.ends>%s")
        args.append(now)
    elif state:
        if state == "pending":
            filters.append("a.event_id IS NULL")
        filters.append("a.state=%s")
        args.append(state)
        if state in ("pending", "approved"):
            filters.append(
                "(a.event_id IS NOT NULL OR coalesce(a.deadline,a.pickup_until,a.ends)>%s)"
            )
            args.append(now)
    rows = ctx.conn.execute(
        """SELECT a.*,w.name AS site_name,count(*) OVER() AS total,
           CASE WHEN a.event_id IS NOT NULL AND a.state='pending' THEN
             (SELECT count(*) FROM applications q WHERE (q.org_id,q.site_id,q.event_id)=(a.org_id,a.site_id,a.event_id)
               AND q.state='pending' AND (q.queued_at,q.id)<=(a.queued_at,a.id)) END AS position
           FROM applications a
         JOIN workplaces w ON (a.org_id,a.site_id)=(w.org_id,w.id) WHERE """
        + " AND ".join(filters)
        + " ORDER BY a.submitted_at DESC,a.id LIMIT %s OFFSET %s",
        (*args, limit, offset),
    ).fetchall()
    results = []
    for row in rows:
        contact = read_contact(ctx, row, now)
        results.append(
            {
                **summary(row, now),
                "version": row["version"],
                **({"position": row["position"]} if row["position"] and row["ends"] > now else {}),
                "site_id": row["site_id"],
                "site_name": row["site_name"],
                "resource_id": row["resource_id"],
                "source": row["source"],
                **(
                    {
                        "notification": "seen"
                        if row["promotion_seen_at"]
                        else "checked"
                        if row["promotion_checked_at"]
                        else "member"
                        if row["member_user"]
                        else "desk"
                    }
                    if row["promoted_at"] and row["state"] == "approved" and row["ends"] > now
                    else {}
                ),
                "name": contact.get("name", "") if contact is not None else None,
                "affiliation": contact["affiliation"] if contact else None,
                "total": row["total"],
            }
        )
    if excel:
        return sheets.admin_file(ctx, "applications", site, results)
    return page(results)


@router.post("/v1/admin/events/{site}/{event_id}/results")
def results(site: UUID, event_id: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("visitor", "forms")
    ctx.allow_site(site)
    ctx.workplace(site)
    event = needed(
        ctx.conn.execute(
            "SELECT fields FROM events WHERE org_id=%s AND site_id=%s AND id=%s",
            (ctx.org, site, event_id),
        ).fetchone()
    )
    now = epoch()
    counts = {}

    def add(q):
        key = (q["key"], q["label"], q["kind"])
        if key not in counts:
            counts[key] = {"key": q["key"], "label": q["label"], "choices": {}}
        for option in q["options"] or ["확인"]:
            counts[key]["choices"].setdefault(option, 0)
        if "value" in q:
            counts[key]["choices"][q["value"]] += 1

    for question in event["fields"]:
        if question["visible"] and question["kind"] in ("select", "check"):
            add(question)
    with ctx.conn.cursor(name="participant_responses") as rows:
        rows.execute(
            """SELECT id,site_id,kind,ends,contact_box FROM applications WHERE org_id=%s AND site_id=%s
            AND event_id=%s AND state IN ('approved','completed') AND contact_box IS NOT NULL AND ends>%s""",
            (ctx.org, site, event_id, now - KEEP),
        )
        for row in rows:
            data = read_contact(ctx, row, now)
            for answer in (data or {}).get("answers", []):
                if answer["kind"] in ("select", "check"):
                    add(answer)
    ctx.audit("event.results", event_id, site)
    return list(counts.values())


@router.get("/v1/admin/application-counts")
def application_counts(site_id: UUID | None = None, ctx: Admin = Depends(admin)):
    ctx.contract.require_any(*KINDS)
    site = ctx.allow_site(site_id)
    return ctx.conn.execute(
        """SELECT kind,
             count(*) FILTER (WHERE event_id IS NULL AND state='pending' AND coalesce(deadline,pickup_until,ends)>%s) AS pending,
             count(*) FILTER (WHERE state='approved' AND coalesce(deadline,pickup_until,ends)>%s) AS approved,
             count(*) FILTER (WHERE state='in_use') AS active,
             count(*) FILTER (WHERE state='in_use' AND ends+coalesce((conditions->>'overdue_grace')::int,0)*60<=%s) AS overdue
          FROM applications WHERE org_id=%s AND (%s::uuid IS NULL OR site_id=%s)
          AND kind=ANY(%s) AND state IN ('pending','approved','in_use') GROUP BY kind""",
        (epoch(), epoch(), epoch(), ctx.org, site, site, ctx.contract.kinds),
    ).fetchall()


def clear_expired(conn: Connection, org: UUID, *, apply: bool, limit: int):
    rows = conn.execute(
        """SELECT id,site_id FROM fp.applications WHERE org_id=%s AND ends<=%s
           AND contact_box IS NOT NULL ORDER BY ends,id LIMIT %s FOR UPDATE SKIP LOCKED""",
        (org, epoch() - KEEP, limit),
    ).fetchall()
    if apply:
        for row in rows:
            conn.execute(
                "UPDATE fp.applications SET contact_box=NULL WHERE org_id=%s AND site_id=%s AND id=%s",
                (org, row["site_id"], row["id"]),
            )
            conn.execute(
                """INSERT INTO fp.audit_logs(org_id,site_id,actor_id,action,target_id)
                   VALUES (%s,%s,%s,'application.expired',%s)""",
                (org, row["site_id"], org, row["id"]),
            )
    return len(rows)
