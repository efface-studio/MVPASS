import secrets
from io import BytesIO
from uuid import UUID

from PIL import Image, PngImagePlugin

from facepass.manage import create_admin
from facepass.security import b64, decode
from tests.support import SYNC, Trial
from tests.test_applications import apply, portal
from tests.test_local_attendance import PING, paired


def logo(size=(800, 240), color="#6B21A8"):
    output = BytesIO()
    tags = PngImagePlugin.PngInfo()
    tags.add_text("Description", "metadata-not-for-distribution")
    Image.new("RGBA", size, color).save(output, format="PNG", pnginfo=tags)
    return b64(output.getvalue())


def test_brand_views_are_scoped_and_revisioned(trial):
    t = trial
    path = "/branding"
    terminal = paired(t)
    headers = {"x-organization": t.slug}
    key = portal(t)
    assert t.admin("GET", path) == {"revision": 0, "logo": None, "accent": None}
    assert terminal.post("branding", {"revision": 0})["action"] == "unchanged"
    data = {"revision": 0, "logo": logo(), "accent": "#8a33ff"}
    result = t.admin("PUT", path, data)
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
    t.admin("PUT", path, data, 409)
    color = t.admin("PUT", path, {"revision": 1, "accent": "#FFFFFF"})
    assert color["logo"] == result["logo"] and color["revision"] == 2
    reset = t.admin("PUT", path, {"revision": 2, "logo": None, "accent": None})
    assert reset == {"revision": 3, "logo": None, "accent": None}
    assert "branding" not in apply(t, "catalog", {"key": key})
    assert terminal.post("branding", {"revision": 1})["logo"] is None


def test_brand_scopes_and_image_safety(trial):
    t = trial
    path = "/branding"
    data = {"revision": 0, "accent": "#346611"}
    for bad in (
        {"accent": "#abc;"},
        {"accent": "var(--x)"},
        {"logo": ""},
        {"logo": "!"},
        {"logo": logo((1640, 1))},
        {"logo": logo((50, 50), "#00000000")},
        {"logo": b64(b"<svg></svg>")},
    ):
        t.admin("PUT", path, {**data, **bad}, 422)
    updated = t.admin("PUT", path, data)
    secret = secrets.token_urlsafe(16)
    create_admin(t.slug, "manager-brand", secret, "manager", UUID(t.site))
    t.login("manager-brand", secret)
    assert t.admin("GET", path) == updated
    t.admin("PUT", path, {**data, "revision": 1}, 403)
    other = Trial(t.http, t.cfg, t.authority, platform="ipados")
    assert other.admin("GET", path)["revision"] == 0
    other.admin("PUT", path, {"revision": 0, "accent": "#121212"})
    assert (
        t.http.get("/v1/tenant/info", headers={"x-organization": t.slug}).json()["branding"]
        == updated
    )
