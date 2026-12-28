"""Public customer addresses. Only a single registered label selects a tenant."""

import re
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, RedirectResponse
from psycopg import Connection

from . import branding
from .db import bind, connection
from .features import contract_for

router = APIRouter(prefix="/v1/tenant", tags=["기관 주소"])
RESERVED = frozenset(("admin", "www", "api", "devices", "mail"))
LABEL = re.compile(r"[a-z0-9가-힣](?:[a-z0-9가-힣-]{0,61}[a-z0-9가-힣])?")


def address(value: str) -> str:
    # Do not let IDNA mappings turn alternate punctuation into extra labels.
    label = value.strip().lower()
    if not LABEL.fullmatch(label):
        raise ValueError("기관 주소를 확인하세요.")
    try:
        code = label.encode("idna")
        text = code.decode("idna")
    except UnicodeError as exc:
        raise ValueError("기관 주소를 확인하세요.") from exc
    if not LABEL.fullmatch(text) or text in RESERVED or len(code) > 63:
        raise ValueError("기관 주소를 확인하세요.")
    return code.decode("ascii")


def tenant(request: Request, *, allow_main: bool = False) -> str | None:
    cfg = request.app.state.settings
    if not cfg.tenant_domain:
        return None  # a dedicated local installation
    host = request.headers.get("host", "").lower()
    suffix = "." + cfg.tenant_domain
    if allow_main and host == cfg.tenant_domain:
        return None  # previously issued public application links
    if host.endswith(suffix):
        slug = host[: -len(suffix)]
        try:
            if address(slug) == slug:
                return slug
        except ValueError:
            pass
    raise HTTPException(404, "기관 주소를 확인해 주세요.")


def check_origin(request: Request):
    cfg = request.app.state.settings
    slug = tenant(request, allow_main=True)
    expected = f"https://{slug}.{cfg.tenant_domain}" if slug else cfg.origin
    if request.headers.get("origin") != expected:
        raise HTTPException(403, "요청 출처를 확인할 수 없습니다")


def resolve(conn: Connection, slug: str) -> UUID | None:
    return conn.execute("SELECT fp.resolve_org(%s) AS id", (slug,)).fetchone()["id"]


def registered(request: Request, conn: Connection):
    slug = tenant(request)
    if slug is None and not request.app.state.settings.tenant_domain:
        try:
            slug = address(request.headers.get("x-organization", ""))
        except ValueError:
            return None
    if not slug or not (org := resolve(conn, slug)):
        return None
    bind(conn, org)
    policy = contract_for(conn, org)
    if not policy.enabled or resolve(conn, slug) != org:
        return None
    return org, policy


def previous_page(request: Request) -> RedirectResponse | None:
    """Only opt-in former web addresses may follow their original organization."""
    cfg = request.app.state.settings
    pool = request.app.state.control
    if not cfg.previous_web_labels or not cfg.tenant_domain or pool is None:
        return None
    previous = tenant(request)
    if previous not in cfg.previous_web_labels:
        return None
    # The gateway overwrites both headers on a tenant document check.
    if request.headers.get("x-forwarded-method") not in {"GET", "HEAD"}:
        return None
    uri = request.headers.get("x-forwarded-uri", "")
    if uri.partition("?")[0] not in {"/", "/admin", "/apply", "/install"}:
        return None
    with pool.connection() as conn:
        target = conn.execute(
            """SELECT o.slug FROM control.addresses a JOIN fp.organizations o ON o.id=a.org_id
               WHERE a.slug=%s AND a.slug<>o.slug AND o.enabled""",
            (previous,),
        ).fetchone()
    if not target:
        return None
    try:
        code = address(target["slug"])
    except ValueError:
        return None
    if code != target["slug"] or code == previous:
        return None
    return RedirectResponse(
        f"https://{code}.{cfg.tenant_domain}{uri}",
        status_code=302,
        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"},
    )


@router.get("/check")
def check(request: Request, conn: Connection = Depends(connection, scope="function")):
    """The gateway checks documents before handing them to the web server."""
    if not registered(request, conn):
        if redirect := previous_page(request):
            return redirect
        return HTMLResponse(
            '<!doctype html><html lang="ko"><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            '<title>MVPASS · 기관 주소 확인</title><main style="margin:15vh auto;padding:24px;'
            'max-width:440px;font-family:system-ui;color:#151c2a"><h1>기관 주소를 확인해 주세요.</h1>'
            "<p>등록되지 않았거나 현재 이용할 수 없는 주소입니다.</p>"
            '<a href="https://mvpass.kr/">MVPASS 홈으로</a></main></html>',
            status_code=404,
        )
    return Response(status_code=204)


@router.get("/info")
def info(request: Request, conn: Connection = Depends(connection, scope="function")):
    found = registered(request, conn)
    if not found:
        raise HTTPException(404, "기관 주소를 확인해 주세요.")
    org, _ = found
    info = conn.execute("SELECT slug,name FROM organizations WHERE id=%s", (org,)).fetchone()
    return {**info, **branding.public_brand(conn, org)}
