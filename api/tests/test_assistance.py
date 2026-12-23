"""Signed station calls, without member details."""

import secrets
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID, uuid4

from facepass import admin, device
from facepass.manage import create_admin
from facepass.schema import HELP_LIFETIME
from tests.support import SYNC, Trial


def calls(t):
    return [d["assistance"] for d in t.admin("GET", "/devices") if d["assistance"]]


def test_staff_assistance_lifecycle(trial, monkeypatch):
    t = trial
    d = t.pair(t.site, "android", "attendance")[0]
    path = f"/devices/{d.id}/help"
    with ThreadPoolExecutor(max_workers=3) as pool:
        assert (
            list(pool.map(lambda _: d.post("help", {"language": "zh"})["status"], range(3)))
            == ["requested"] * 3
        )
    [first] = calls(t)
    assert set(first) == {"id", "language", "requested_at", "accepted"}
    assert not first["accepted"] and first["language"] == "zh"
    t.admin("POST", path, {"id": first["id"], "action": "complete"}, 409)
    t.admin("POST", path, {"id": str(uuid4()), "action": "accept"}, 409)
    t.admin("POST", path, {"id": first["id"], "action": "accept"}, 204)
    assert d.post("help", {"language": "en"})["status"] == "accepted"
    assert calls(t) == [{**first, "accepted": True}]
    assert d.post("sync", SYNC)["assistance"] == "accepted"
    t.admin("POST", path, {"id": first["id"], "action": "complete"}, 204)
    assert not calls(t)
    d.post("help", {"language": "ja"})
    [new] = calls(t)
    assert new["id"] != first["id"]
    t.admin("POST", path, {"id": first["id"], "action": "complete"}, 409)
    with monkeypatch.context() as m:
        for module in (admin, device):
            m.setattr(module, "epoch", lambda: new["requested_at"] + HELP_LIFETIME)
        assert calls(t) == []
        t.admin("POST", path, {"id": new["id"], "action": "accept"}, 409)
    t.admin("POST", f"/devices/{d.id}/command", {"command": "block"})
    d.post("help", {"language": "ko"}, 403)
    t.admin("POST", f"/devices/{d.id}/command", {"command": "resume"})
    assert calls(t) == []


def test_staff_assistance_site_role_and_tenant(trial):
    t = trial
    d = t.pair(t.site, "ipados", "attendance")[0]
    t.device.post("help", {"language": "ko"}, 403)
    d.post("help", {"language": "ko", "personal": "unexpected"}, 422)
    d.post("help", {"language": "xx"}, 422)
    assert calls(t) == []
    d.post("help", {"language": "ko"})
    [first] = calls(t)
    pw = secrets.token_urlsafe(25)
    second = t.admin("POST", "/sites", {"name": "분관"}, 201)["id"]
    path = f"/devices/{d.id}/help"
    data = {"id": first["id"], "action": "accept"}
    for name, role, site in (
        ("desk", "manager", t.site),
        ("outside", "manager", second),
        ("reader", "auditor", t.site),
    ):
        create_admin(t.slug, name, pw, role, UUID(site))
    t.login("outside", pw)
    assert not calls(t)
    t.admin("POST", path, data, 404)
    t.login("reader", pw)
    t.admin("POST", path, data, 403)
    t.login("desk", pw)
    t.admin("POST", path, data, 204)
    other = Trial(t.http, t.cfg, t.authority)
    assert not calls(other)
    other.admin("POST", path, data, 404)
