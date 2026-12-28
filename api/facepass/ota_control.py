"""Review and publish a single, atomic batch for explicitly selected kiosk fleets."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from psycopg.types.json import Jsonb
from pydantic import Field, model_validator

from . import sheets
from .db import bind
from .ota import MAX_REVISION, Display
from .platform_console import Operator, operator
from .releases import FILES, Platform, platform_for, release
from .schema import Data, Digest, Label

router = APIRouter(prefix="/v1/platform/ota", tags=["키오스크 업데이트 관리"])


class Change(Data):
    revision: int = Field(strict=True, ge=0, le=MAX_REVISION)


class Target(Data):
    org: UUID
    platform: Platform
    digest: Digest | None = None


class Publish(Change):
    title: Label
    kind: Literal["display", "app"]
    targets: list[Target] = Field(min_length=1, max_length=3000)
    display: Display | None = None

    @model_validator(mode="after")
    def selection(self):
        if len({(t.org, t.platform) for t in self.targets}) != len(self.targets):
            raise ValueError("대상이 중복되었습니다.")
        if self.kind == "display":
            if not self.display or any(t.digest is not None for t in self.targets):
                raise ValueError("화면 설정을 확인하세요.")
        elif self.display is not None or not all(t.digest for t in self.targets):
            raise ValueError("설치 파일을 확인하세요.")
        return self


def advance(ctx: Operator, revision: int):
    row = ctx.conn.execute(
        "UPDATE control.ota_clock SET revision=revision+1 WHERE revision=%s RETURNING revision",
        (revision,),
    ).fetchone()
    if not row:
        raise HTTPException(409, "다른 발행 또는 중단 내역이 있습니다. 새로 고침 후 확인하세요.")
    return row["revision"]


def audit(ctx: Operator, action: str, org: UUID, number: int, platforms: list[str], kind: str):
    ctx.conn.execute(
        """INSERT INTO control.changes(operator_id,action,org_id,snapshot)
        VALUES (%s,%s,%s,%s)""",
        (ctx.id, action, org, Jsonb({"publication": number, "platforms": platforms, "kind": kind})),
    )


def fleet_organizations(ctx: Operator):
    return ctx.conn.execute(
        """SELECT id,slug,name,enabled AND 'kiosk'=ANY(features) AS active
        FROM fp.organizations ORDER BY name,id"""
    ).fetchall()


def paired(ctx: Operator, key: UUID):
    bind(ctx.conn, key)
    devices = ctx.conn.execute(
        """SELECT d.id,d.name,d.platform,d.app_version,d.last_seen,
        COALESCE(d.last_seen>now()-interval '135 seconds',false) AS online,
        r.version,r.build,r.display_revision,r.app_revision,r.status,r.last_seen AS reported
        FROM devices d LEFT JOIN kiosk_receipts r ON r.org_id=d.org_id AND r.device_id=d.id
        WHERE d.org_id=%s AND d.state='paired' ORDER BY d.name,d.id""",
        (key,),
    ).fetchall()
    for device in devices:
        device["system"] = platform_for(device["platform"])
    return devices


@router.get("/devices.xlsx")
def download(
    q: str = Query("", max_length=120),
    system: Platform | None = None,
    status: Literal["unreported", "online", "offline"] | None = None,
    ctx: Operator = Depends(operator),
):
    term = q.strip().lower()
    rows = []
    for org in fleet_organizations(ctx):
        try:
            address = org["slug"].encode("ascii").decode("idna")
        except UnicodeError:
            address = org["slug"]
        for device in paired(ctx, org["id"]):
            if system and device["system"] != system:
                continue
            if status == "unreported" and device["reported"]:
                continue
            if status in {"online", "offline"} and device["online"] != (status == "online"):
                continue
            if (
                term
                and term
                not in " ".join((org["name"], org["slug"], address, device["name"])).lower()
            ):
                continue
            rows.append({**device, "organization": org["name"], "address": address})
            sheets.check_limit(len(rows))
    return sheets.operator_file(ctx, "fleet", rows)


@router.get("/history.xlsx")
def publication_history(ctx: Operator = Depends(operator)):
    rows = ctx.conn.execute(
        """SELECT revision,title,kind,created_at,stopped_at,count(DISTINCT org_id) AS organizations,
            array_agg(DISTINCT platform ORDER BY platform) AS platforms
        FROM kiosk_updates GROUP BY revision,title,kind,created_at,stopped_at
        ORDER BY revision DESC LIMIT %s""",
        (sheets.FETCH_ROWS,),
    ).fetchall()
    return sheets.operator_file(ctx, "publications", rows)


@router.get("")
def overview(request: Request, ctx: Operator = Depends(operator)):
    cfg = request.app.state.settings
    clock = ctx.conn.execute("SELECT revision FROM control.ota_clock").fetchone()["revision"]
    organizations = fleet_organizations(ctx)
    common = {k: release(cfg, k, UUID(int=0)) for k in FILES if k != "ios"}
    for org in organizations:
        key = org["id"]
        packages = {**common, "ios": release(cfg, "ios", key)}
        org["packages"] = {k: p.info.public() for k, p in packages.items() if p}
        org["devices"] = paired(ctx, key)
    current = ctx.conn.execute(
        """SELECT DISTINCT ON (org_id,platform,kind) org_id,platform,kind,revision,stopped_at,title,payload
           FROM kiosk_updates ORDER BY org_id,platform,kind,revision DESC"""
    ).fetchall()
    history = ctx.conn.execute(
        """SELECT revision,title,kind,created_at,stopped_at, count(DISTINCT org_id) AS organizations,
            array_agg(DISTINCT platform ORDER BY platform) AS platforms,
            CASE WHEN kind='display' THEN (array_agg(payload))[1] END AS display
        FROM kiosk_updates GROUP BY revision,title,kind,created_at,stopped_at
        ORDER BY revision DESC LIMIT 30"""
    ).fetchall()
    return {
        "revision": clock,
        "organizations": organizations,
        "current": current,
        "history": history,
    }


@router.post("", status_code=201)
def publish(data: Publish, request: Request, ctx: Operator = Depends(operator)):
    number = advance(ctx, data.revision)
    groups: dict[UUID, list[str]] = {}
    values = []
    for target in sorted(data.targets, key=lambda t: (t.org, t.platform)):
        org, platform = target.org, target.platform
        if org not in groups:
            row = ctx.conn.execute(
                """SELECT id FROM fp.organizations WHERE id=%s AND enabled
                   AND 'kiosk'=ANY(features) FOR SHARE""",
                (org,),
            ).fetchone()
            if not row:
                raise HTTPException(409, "이용 중인 기관과 키오스크 기능을 확인하세요.")
            groups[org] = []
        groups[org].append(platform)
        if data.display:
            payload = data.display.model_dump()
        else:
            package = release(request.app.state.settings, platform, org)
            if not package or package.info.sha256 != target.digest:
                raise HTTPException(409, "서명된 설치 파일이 없거나 변경됐습니다. 다시 확인하세요.")
            payload = package.info.public()
            previous = ctx.conn.execute(
                """SELECT payload FROM kiosk_updates WHERE org_id=%s AND platform=%s AND kind='app'
                ORDER BY revision DESC LIMIT 1""",
                (org, platform),
            ).fetchone()
            if (
                previous
                and previous["payload"] != payload
                and payload["build"] <= previous["payload"]["build"]
            ):
                raise HTTPException(409, "기존에 발행한 빌드보다 높은 빌드가 필요합니다.")
        values.append((org, platform, number, data.kind, data.title, Jsonb(payload)))
    with ctx.conn.cursor() as cursor:
        cursor.executemany(
            """INSERT INTO kiosk_updates(org_id,platform,revision,kind,title,payload)
            VALUES (%s,%s,%s,%s,%s,%s)""",
            values,
        )
    for org, platforms in groups.items():
        audit(ctx, "ota.published", org, number, platforms, data.kind)
    return {"revision": number, "targets": len(values)}


@router.post("/{number}/stop")
def stop(number: int, data: Change, ctx: Operator = Depends(operator)):
    updated = advance(ctx, data.revision)
    if not 0 < number < updated:
        raise HTTPException(404, "발행 내역을 확인하세요.")
    rows = ctx.conn.execute(
        """UPDATE kiosk_updates SET stopped_at=now() WHERE revision=%s AND stopped_at IS NULL
        RETURNING org_id,platform,kind""",
        (number,),
    ).fetchall()
    if not rows:
        raise HTTPException(409, "이미 중단되었거나 없는 발행입니다.")
    groups: dict[UUID, list[str]] = {}
    for row in rows:
        groups.setdefault(row["org_id"], []).append(row["platform"])
    for org, platforms in groups.items():
        audit(ctx, "ota.stopped", org, number, platforms, rows[0]["kind"])
    return {"revision": updated, "targets": len(rows)}
