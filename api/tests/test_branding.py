import os
import secrets
from io import BytesIO
from uuid import UUID

import pytest
from PIL import Image, PngImagePlugin

from facepass.manage import create_admin
from facepass.security import b64, decode
from tests.support import SYNC, Trial
from tests.test_applications import apply, portal
from tests.test_local_attendance import PING, paired
from tests.test_platform_console import BASE, staff

console = pytest.mark.skipif(
    not os.getenv("FP_CONTROL_URL"), reason="운영자 전용 테스트 DB 접속 설정 필요"
)


def platform_brand(t):
    headers = staff(t)
    org = BASE + "/organizations/" + t.org

    def put(data, status=200):
        rev = t.http.get(org, headers=headers).json()["organization"]["revision"]
        response = t.http.put(
            org + "/branding", json={"org_revision": rev, **data}, headers=headers
        )
        assert response.status_code == status, (response.status_code, response.json().get("detail"))
        return response.json()

    return put


def logo(size=(800, 240), color="#6B21A8"):
    output = BytesIO()
    tags = PngImagePlugin.PngInfo()
    tags.add_text("Description", "metadata-not-for-distribution")
    Image.new("RGBA", size, color).save(output, format="PNG", pnginfo=tags)
    return b64(output.getvalue())


@console
def test_brand_views_are_scoped_and_revisioned(trial):
    t = trial
    path = "/branding"
    terminal = paired(t)
    headers = {"x-organization": t.slug}
    key = portal(t)
    assert t.admin("GET", path) == {"revision": 0, "logo": None, "accent": None}
    assert terminal.post("branding", {"revision": 0})["action"] == "unchanged"
    data = {"revision": 0, "logo": logo(), "accent": "#8a33ff"}
    put = platform_brand(t)
    result = put(data)
    assert t.admin("GET", path) == result
    assert t.http.get(BASE + "/organizations/" + t.org + "/branding").json() == result
    audit = t.http.get(BASE + "/organizations/" + t.org).json()["history"][0]
    assert audit["action"] == "branding" and "logo" not in audit["snapshot"]
    assert result["logo"] not in str(audit)
    t.admin("PUT", path, {"revision": 1, "logo": None, "accent": "#FFFFFF"}, 405)
    assert t.admin("GET", path) == result
    assert result["accent"] == "#8A33FF" and result["revision"] == 1
    raw = decode(result["logo"])
    assert len(raw) <= 49152 and b"metadata-not-for-distribution" not in raw
    image = Image.open(BytesIO(raw))
    assert image.format == "PNG" and image.width <= 720 and image.height <= 240
    for route in ("home", "info"):
        assert t.http.get("/v1/tenant/" + route, headers=headers).json()["branding"] == result
    assert apply(t, "catalog", {"key": key})["branding"] == result
    assert terminal.post("local-sync", PING)["brand_revision"] == result["revision"]
    assert t.device.post("sync", SYNC)["brand_revision"] == result["revision"]
    signed = terminal.post("branding", {"revision": 0})
    assert signed["action"] == "branding" and signed["logo"] == result["logo"]
    put(data, 409)
    put({**data, "revision": 1, "org_revision": 1}, 409)
    color = put({"revision": 1, "accent": "#FFFFFF"})
    assert color["logo"] == result["logo"] and color["revision"] == 2
    reset = put({"revision": 2, "logo": None, "accent": None})
    assert reset == {"revision": 3, "logo": None, "accent": None}
    assert "branding" not in apply(t, "catalog", {"key": key})
    assert terminal.post("branding", {"revision": 1})["logo"] is None


@console
def test_brand_scopes_and_image_safety(trial):
    t = trial
    path = "/branding"
    data = {"revision": 0, "accent": "#346611"}
    put = platform_brand(t)
    for bad in (
        {"accent": "#abc;"},
        {"accent": "var(--x)"},
        {"logo": ""},
        {"logo": "!"},
        {"logo": logo((1640, 1))},
        {"logo": logo((50, 50), "#00000000")},
        {"logo": b64(b"<svg></svg>")},
    ):
        put({**data, **bad}, 422)
    updated = put(data)
    secret = secrets.token_urlsafe(16)
    create_admin(t.slug, "manager-brand", secret, "manager", UUID(t.site))
    t.login("manager-brand", secret)
    assert t.admin("GET", path) == updated
    t.admin("PUT", path, {**data, "revision": 1}, 405)
    other = Trial(t.http, t.cfg, t.authority, platform="ipados")
    assert other.admin("GET", path)["revision"] == 0
    platform_brand(other)({"revision": 0, "accent": "#121212"})
    assert (
        t.http.get("/v1/tenant/info", headers={"x-organization": t.slug}).json()["branding"]
        == updated
    )


def test_org_owner_can_only_read_branding(trial):
    t = trial
    path = "/branding"
    update = {"revision": 0, "accent": "#FFFFFF", "logo": logo()}
    t.admin("PUT", path, update, 405)
    assert t.admin("GET", path)["revision"] == 0
    endpoint = BASE + "/organizations/" + t.org + path
    if os.getenv("FP_CONTROL_URL"):
        assert t.http.get(endpoint).status_code == 401
        assert t.http.put(endpoint, json={**update, "org_revision": 1}).status_code == 401
        staff(t)
        assert t.http.put(endpoint, json={**update, "org_revision": 1}).status_code == 403
    with t.http.app.state.pool.connection() as db:
        for op in ("INSERT", "UPDATE", "DELETE"):
            assert not db.execute(
                "SELECT has_table_privilege('fp.organization_branding',%s) AS allowed", (op,)
            ).fetchone()["allowed"]
        for col in ("logo", "accent", "revision"):
            assert not db.execute(
                "SELECT has_column_privilege('fp.organization_branding',%s,'UPDATE') AS allowed",
                (col,),
            ).fetchone()["allowed"]
