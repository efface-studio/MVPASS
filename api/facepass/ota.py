"""Only the signed device listener issues short-lived, per-file installation grants."""

import hmac
import re
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from psycopg import Connection
from pydantic import Field, field_validator

from . import install
from .db import bind, connection
from .device import Terminal, terminal
from .features import contract_for
from .releases import FILES, Platform, release
from .schema import Code, Data, SignedReply
from .security import epoch
from .tenants import resolve, tenant

router = APIRouter(tags=["키오스크 OTA"])
files = APIRouter(tags=["발행된 키오스크 앱 다운로드"])
MAX_REVISION = 2**53 - 1
LIFETIME = 600


def platform_for(platform: str) -> Platform:
    return "ios" if platform == "ipados" else platform


class Display(Data):
    # Declarative, plain text only. A release cannot supply code, HTML or network locations.
    ko: str = ""
    en: str = ""
    zh: str = ""
    ja: str = ""
    language: Literal["ko", "en", "zh", "ja"] = "ko"
    large: bool = Field(False, strict=True)
    background: Literal["lobby", "light", "white"] = "lobby"

    @field_validator("ko", "en", "zh", "ja")
    @classmethod
    def greeting(cls, value: str):
        value = value.strip()
        if not value:
            return value
        if (
            len(value) > 80
            or value.count("\n") > 1
            or value.count("{기관명}") != 1
            or any(c in value.replace("{기관명}", "") for c in "<>{}")
            or not value.replace("\n", " ").isprintable()
        ):
            raise ValueError("환영 문구는 {기관명}을 한 번 포함하고 두 줄, 80자 이내로 입력하세요.")
        return value


class Report(Data):
    version: Code
    build: int = Field(strict=True, ge=1, le=2**31 - 1)
    display: int = Field(strict=True, ge=0, le=MAX_REVISION)
    app: int = Field(strict=True, ge=0, le=MAX_REVISION)
    status: Literal["idle", "waiting", "approval", "downloading", "installing", "failed"] = "idle"


def latest(conn: Connection, org: UUID, platform: Platform) -> dict:
    rows = conn.execute(
        """SELECT DISTINCT ON (kind) kind,revision,payload,stopped_at
        FROM kiosk_updates WHERE org_id=%s AND platform=%s ORDER BY kind,revision DESC""",
        (org, platform),
    )
    return {r["kind"]: r for r in rows if r["stopped_at"] is None}


def url(cfg, slug: str, ref: str, revision: int, name: str, until: int) -> str:
    path = f"/v1/install/updates/{ref}/{revision}/{name}"
    token = install.proof(cfg, "ota-file", f"{slug}:{path}:{until}")
    return f"{install.base(cfg, slug)}{path}?until={until}&proof={token}"


@router.post("/v1/device/ota", response_model=SignedReply)
def check(data: Report, t: Terminal = Depends(terminal)):
    t.contract.require("kiosk")
    if (
        not t.workplace_row["enabled"]
        or t.workplace_row["deleted_at"]
        or data.version != t.row["app_version"]
    ):
        raise HTTPException(409, "기기 정보를 먼저 동기화해 주세요.")
    platform = platform_for(t.row["platform"])
    releases = latest(t.conn, t.org, platform)
    display = releases.get("display")
    app = releases.get("app")
    state = "idle"
    bundle = None
    revision = 0
    if app:
        revision = app["revision"]
        package = app["payload"]
        if data.build == package["build"]:
            state = "installed" if data.version == package["version"] else "failed"
        elif data.build > package["build"]:
            state = "newer"
        elif data.app > revision or (package.get("valid_until") or MAX_REVISION) <= epoch():
            state = "failed"
        else:
            state = data.status if data.app == revision and data.status != "idle" else "waiting"
            ref = install.encode(t.org.bytes + t.actor.bytes)
            slug = t.conn.execute(
                "SELECT slug FROM organizations WHERE id=%s", (t.org,)
            ).fetchone()["slug"]
            until = min(epoch() + LIFETIME, package.get("valid_until") or MAX_REVISION)
            name = "manifest.plist" if platform == "ios" else FILES[platform][0]
            bundle = {
                **package,
                "revision": revision,
                "until": until,
                "url": url(t.cfg, slug, ref, revision, name, until),
            }
    t.conn.execute(
        """INSERT INTO kiosk_receipts(org_id,site_id,device_id,version,build,display_revision,app_revision,status)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
        ON CONFLICT (org_id,device_id) DO UPDATE SET version=excluded.version,build=excluded.build,
        display_revision=excluded.display_revision, app_revision=excluded.app_revision,
        status=excluded.status,last_seen=now()""",
        (t.org, t.site, t.actor, data.version, data.build, data.display, revision, state),
    )
    return t.reply(
        "ota",
        platform=platform,
        display=(
            {"revision": display["revision"], **display["payload"]}
            if display and display["revision"] > data.display
            else None
        ),
        app=bundle,
    )


@files.api_route("/v1/install/updates/{ref}/{revision}/{name}", methods=["GET", "HEAD"])
def download(
    ref: str,
    revision: int,
    name: str,
    request: Request,
    conn: Connection = Depends(connection, scope="function"),
):
    cfg = request.app.state.settings
    slug = tenant(request)
    raw = request.query_params.get("until", "")
    if (
        not re.fullmatch(r"[0-9]{1,12}", raw)
        or not epoch() < int(raw) <= epoch() + LIFETIME + 60
        or name not in {"manifest.plist", *(n for n, _ in FILES.values())}
    ):
        raise install.expired()
    org, device = install.decode(ref)
    if slug and resolve(conn, slug) != org:
        raise install.expired()
    bind(conn, org)
    row = conn.execute(
        """SELECT d.platform,o.slug FROM devices d
        JOIN organizations o ON o.id=d.org_id
        JOIN workplaces w ON w.org_id=d.org_id AND w.id=d.site_id
        JOIN device_credentials c ON c.org_id=d.org_id AND c.device_id=d.id
        WHERE d.org_id=%s AND d.id=%s AND d.state='paired' AND c.public_key IS NOT NULL
        AND w.enabled AND w.deleted_at IS NULL AND o.enabled""",
        (org, device),
    ).fetchone()
    if not row or (slug and row["slug"] != slug):
        raise install.expired()
    slug = row["slug"]
    until = int(raw)
    expected = url(cfg, slug, ref, revision, name, until).rsplit("=", 1)[1]
    if not hmac.compare_digest(
        expected.encode(), request.query_params.get("proof", "").encode()
    ) or not contract_for(conn, org).has("kiosk"):
        raise install.expired()
    platform = platform_for(row["platform"])
    current = latest(conn, org, platform).get("app")
    if not current or current["revision"] != revision:
        raise install.expired()
    package = release(cfg, platform, org)
    if not package or package.info.public() != current["payload"]:
        raise install.expired()
    if name == "manifest.plist" and platform == "ios":
        ipa = url(cfg, slug, ref, revision, FILES[platform][0], until)
        return install.apple_manifest(package.info.build, ipa)
    if name != FILES[platform][0]:
        raise install.expired()
    install.validated_range(request, package.info.size)
    return install.installer_file(package)
