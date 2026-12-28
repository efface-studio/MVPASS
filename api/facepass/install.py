"""Invitation-only downloads. Installing an app never pairs it or issues a device credential."""

import base64
import hmac
import plistlib
import re
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from psycopg import Connection
from pydantic import Field

from .auth import Admin, admin
from .branding import public_brand
from .db import bind, connection
from .features import contract_for
from .member_codes import matrix
from .releases import FILES, Platform, Release, release
from .schema import Data
from .security import Settings, epoch
from .tenants import check_origin, resolve, tenant

router = APIRouter(tags=["키오스크 앱 설치"])


class Invitation(Data):
    platform: Platform
    minutes: Literal[15, 60, 1440] = 60


class Claim(Data):
    code: str = Field(pattern=r"^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$", repr=False)


def expired():
    return HTTPException(404, "설치 링크가 만료되었거나 사용할 수 없습니다.")


def encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def decode(ref: str) -> tuple[UUID, UUID]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", ref):
        raise expired()
    data = base64.urlsafe_b64decode(ref + "=")
    if encode(data) != ref:
        raise expired()
    return UUID(bytes=data[:16]), UUID(bytes=data[16:])


def proof(cfg: Settings, scope: str, ref: str) -> str:
    return encode(cfg.mac("app-install/v1/" + scope, ref.encode("ascii")))


def base(cfg: Settings, slug: str) -> str:
    return f"https://{slug}.{cfg.tenant_domain}" if cfg.tenant_domain else cfg.origin


def permission(ctx: Admin):
    ctx.contract.require("kiosk")
    if ctx.role not in ("owner", "manager"):
        raise HTTPException(403, "단말을 관리할 수 있는 계정이 필요합니다.")
    if ctx.site and not ctx.workplace(ctx.site)["enabled"]:
        raise HTTPException(403, "사업장을 먼저 활성화해 주세요.")


# Re-check the issuer and site on every redemption, even with an existing download cookie.
ACTIVE = """
    FROM install_links l
    JOIN organizations o ON o.id=l.org_id AND o.enabled AND l.login_epoch=o.login_epoch
    LEFT JOIN admins a ON a.org_id=l.org_id AND a.id=l.issuer AND a.enabled
        AND a.site_id IS NOT DISTINCT FROM l.site_id AND a.role IN ('owner','manager')
    LEFT JOIN workspace_issuers i ON i.org_id=l.org_id AND i.id=l.platform_actor_id
    LEFT JOIN workplaces w ON w.org_id=l.org_id AND w.id=l.site_id
    WHERE l.org_id=%s AND l.revoked IS NULL AND l.expires>%s
        AND (a.id IS NOT NULL OR i.enabled)
        AND (l.site_id IS NULL OR (w.enabled AND w.deleted_at IS NULL))
"""


@router.get("/v1/admin/install")
def status(ctx: Admin = Depends(admin)):
    permission(ctx)
    now = epoch()
    packages = {}
    for platform in FILES:
        current = release(ctx.cfg, platform, ctx.org)
        packages[platform] = current.info.public() if current else None
    rows = ctx.conn.execute(
        """SELECT l.id,l.platform,l.digest,l.created,l.expires,l.downloads,l.last_download,
        coalesce(a.login,'서비스 운영자') AS issuer,w.name AS site_name """
        + ACTIVE
        + " ORDER BY l.created DESC",
        (ctx.org, now),
    )
    links = []
    for row in rows:
        app = packages[row["platform"]]
        if app and row["digest"] == app["sha256"]:
            links.append({k: v for k, v in row.items() if k != "digest"})
    return {"now": now, "packages": packages, "links": links}


def share(ctx: Admin, link_id: UUID):
    row = ctx.conn.execute(
        "SELECT l.expires,l.digest,l.platform,o.slug " + ACTIVE + " AND l.id=%s",
        (ctx.org, epoch(), link_id),
    ).fetchone()
    if not row:
        raise expired()
    package = release(ctx.cfg, row["platform"], ctx.org)
    if not package or row["digest"] != package.info.sha256:
        raise expired()
    ref = encode(ctx.org.bytes + link_id.bytes)
    url = base(ctx.cfg, row["slug"]) + "/install#" + ref + "." + proof(ctx.cfg, "share", ref)
    return {
        "id": link_id,
        "url": url,
        "matrix": matrix(url),
        "now": epoch(),
        "expires": row["expires"],
        "platform": row["platform"],
    }


@router.post("/v1/admin/install", status_code=201)
def create(data: Invitation, ctx: Admin = Depends(admin)):
    permission(ctx)
    package = release(ctx.cfg, data.platform, ctx.org)
    if not package:
        raise HTTPException(409, "검증된 설치 파일이 아직 없습니다.")
    ctx.conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,409))", (str(ctx.org),))
    now = epoch()
    ctx.conn.execute(
        "DELETE FROM install_links WHERE org_id=%s AND expires<%s", (ctx.org, now - 7 * 86400)
    )
    count = ctx.conn.execute(
        """SELECT count(*) AS n FROM install_links WHERE org_id=%s AND coalesce(issuer,platform_actor_id)=%s AND
        digest=%s AND revoked IS NULL AND expires>%s""",
        (ctx.org, ctx.actor, package.info.sha256, now),
    ).fetchone()["n"]
    if count >= 24:
        raise HTTPException(409, "사용하지 않는 설치 링크를 회수한 뒤 다시 발급해 주세요.")
    end = now + data.minutes * 60
    if package.info.valid_until:
        end = min(end, package.info.valid_until)
    if end <= now:
        raise expired()
    link_id = ctx.conn.execute(
        """INSERT INTO install_links(org_id,site_id,issuer,platform_actor_id,login_epoch,platform,digest,created,expires)
        SELECT id,%s,%s,%s,login_epoch,%s,%s,%s,%s FROM organizations WHERE id=%s RETURNING id""",
        (
            ctx.site,
            None if ctx.platform else ctx.actor,
            ctx.actor if ctx.platform else None,
            data.platform,
            package.info.sha256,
            now,
            end,
            ctx.org,
        ),
    ).fetchone()["id"]
    ctx.audit("install.issued", link_id)
    return share(ctx, link_id)


@router.post("/v1/admin/install/{link_id}/share")
def again(link_id: UUID, ctx: Admin = Depends(admin)):
    permission(ctx)
    invitation = share(ctx, link_id)
    ctx.audit("install.shared", link_id)
    return invitation


@router.delete("/v1/admin/install/{link_id}", status_code=204)
def revoke(link_id: UUID, ctx: Admin = Depends(admin)):
    permission(ctx)
    if not ctx.conn.execute(
        """UPDATE install_links SET revoked=%s WHERE org_id=%s AND id=%s AND revoked IS NULL
        RETURNING id""",
        (epoch(), ctx.org, link_id),
    ).fetchone():
        raise expired()
    ctx.audit("install.revoked", link_id)


@dataclass(frozen=True)
class Permit:
    org: UUID
    link_id: UUID
    origin: str
    name: str
    expires: int
    package: Release


def allowed(request: Request, conn: Connection, ref: str) -> Permit:
    cfg = request.app.state.settings
    org, link = decode(ref)
    slug = tenant(request)
    if slug and resolve(conn, slug) != org:
        raise expired()
    bind(conn, org)
    if not contract_for(conn, org).has("kiosk"):
        raise expired()
    row = conn.execute(
        """SELECT l.platform,l.digest,l.expires,o.name,o.slug """ + ACTIVE + " AND l.id=%s",
        (org, epoch(), link),
    ).fetchone()
    if not row or (slug and slug != row["slug"]):
        raise expired()
    current = release(cfg, row["platform"], org)
    if not current or row["digest"] != current.info.sha256:
        raise expired()
    return Permit(org, link, base(cfg, row["slug"]), row["name"], row["expires"], current)


def cookie(cfg: Settings, ref: str) -> str:
    prefix = "__Host-" if cfg.origin.startswith("https://") else ""
    return prefix + "mvpass-inst-" + ref


def authorize(request: Request, ref: str, *, ota: str | None = None):
    # Check capabilities before any tenant lookup. The web link's fragment is never a file URL.
    cfg = request.app.state.settings
    decode(ref)
    if ota:
        until = request.query_params.get("until", "")
        if not re.fullmatch("[0-9]{1,12}", until) or not epoch() < int(until) <= epoch() + 600:
            raise expired()
        expected = proof(cfg, ota, ref + "." + until)
        value = request.query_params.get("proof", "")
    else:
        expected = proof(cfg, "download", ref)
        value = request.cookies.get(cookie(cfg, ref), "")
    if not hmac.compare_digest(value.encode(), expected.encode()):
        raise expired()


def ota_url(cfg: Settings, permit: Permit, ref: str, kind: str, until: int) -> str:
    name = "manifest.plist" if kind == "manifest" else FILES["ios"][0]
    ticket = proof(cfg, kind, ref + "." + str(until))
    return f"{permit.origin}/v1/install/{ref}/{name}?until={until}&proof={ticket}"


def summary(cfg: Settings, permit: Permit, ref: str, conn: Connection):
    bundle = permit.package.info
    now = epoch()
    return {
        "organization": permit.name,
        **public_brand(conn, permit.org),
        "expires": permit.expires,
        "now": now,
        "package": bundle.public(),
        "download": f"/v1/install/{ref}/{FILES[bundle.platform][0]}",
        "manifest": ota_url(cfg, permit, ref, "manifest", min(now + 600, permit.expires))
        if bundle.platform == "ios"
        else None,
    }


@router.post("/v1/install/open")
def open_install(
    data: Claim,
    request: Request,
    response: Response,
    conn: Connection = Depends(connection, scope="function"),
):
    check_origin(request)
    cfg = request.app.state.settings
    ref, token = data.code.split(".")
    if not hmac.compare_digest(proof(cfg, "share", ref), token):
        raise expired()
    permit = allowed(request, conn, ref)
    response.set_cookie(
        cookie(cfg, ref),
        proof(cfg, "download", ref),
        max_age=max(0, permit.expires - epoch()),
        path="/",
        httponly=True,
        samesite="strict",
        secure=cfg.origin.startswith("https://"),
    )
    return summary(cfg, permit, ref, conn)


@router.get("/v1/install/{ref}/info")
def info(ref: str, request: Request, conn: Connection = Depends(connection, scope="function")):
    authorize(request, ref)
    return summary(request.app.state.settings, allowed(request, conn, ref), ref, conn)


@router.get("/v1/install/{ref}/manifest.plist")
def manifest(ref: str, request: Request, conn: Connection = Depends(connection, scope="function")):
    # iOS's native installer does not carry the browser's cookie. Give it a separate,
    # short-lived, file-specific capability. The invitation and device credentials stay private.
    authorize(request, ref, ota="manifest")
    permit = allowed(request, conn, ref)
    bundle = permit.package.info
    if bundle.platform != "ios":
        raise expired()
    ipa = ota_url(
        request.app.state.settings, permit, ref, "ipa", int(request.query_params["until"])
    )
    return apple_manifest(bundle.build, ipa)


def apple_manifest(build: int, ipa: str) -> Response:
    xml = plistlib.dumps(
        {
            "items": [
                {
                    "assets": [{"kind": "software-package", "url": ipa}],
                    "metadata": {
                        "bundle-identifier": "studio.efface.facepass",
                        "bundle-version": str(build),
                        "kind": "software",
                        "title": "MVPASS",
                    },
                }
            ]
        }
    )
    return Response(xml, media_type="text/xml")


@router.api_route("/v1/install/{ref}/{name}", methods=["GET", "HEAD"])
def download(
    ref: str, name: str, request: Request, conn: Connection = Depends(connection, scope="function")
):
    ota = name == FILES["ios"][0] and "proof" in request.query_params
    authorize(request, ref, ota="ipa" if ota else None)
    permit = allowed(request, conn, ref)
    bundle = permit.package.info
    filename = FILES[bundle.platform][0]
    if name != filename:
        raise expired()
    partial = validated_range(request, bundle.size)
    if request.method == "GET" and (not partial or partial.startswith("bytes=0-")):
        if not conn.execute(
            """UPDATE install_links SET downloads=downloads+1,last_download=%s
            WHERE org_id=%s AND id=%s AND revoked IS NULL AND expires>%s RETURNING id""",
            (epoch(), permit.org, permit.link_id, epoch()),
        ).fetchone():
            raise expired()
    return installer_file(permit.package)


def validated_range(request: Request, size: int) -> str | None:
    partial = request.headers.get("range")
    if partial is not None:
        match = re.fullmatch(r"bytes=([0-9]{0,12})-([0-9]{0,12})", partial)
        if not match or not any(match.groups()):
            raise HTTPException(416, "지원하지 않는 다운로드 범위입니다.")
        start, end = match.groups()
        if (
            (start and int(start) >= size)
            or (end and int(end) < int(start or "0"))
            or (not start and int(end) == 0)
        ):
            raise HTTPException(416, "지원하지 않는 다운로드 범위입니다.")
    return partial


def installer_file(package: Release):
    bundle = package.info
    filename, media_type = FILES[bundle.platform]
    return FileResponse(
        package.path,
        media_type=media_type,
        filename=filename,
        headers={"ETag": f'"{bundle.sha256}"', "Cache-Control": "no-store"},
    )
