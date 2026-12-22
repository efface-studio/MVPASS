"""Signed front-desk requests grant no attendance or administrative permission."""

from uuid import uuid4

from tests.test_applications import action, application, apply, portal, resource
from tests.test_local_attendance import paired


def test_intake_enrollment_and_tenant_boundaries(trial):
    t = trial
    d = paired(t)
    venue = resource(t)
    elsewhere = t.admin("POST", "/sites", {"name": "다른 지점"}, 201)["id"]
    other = resource(t, name="다른 곳", site=elsewhere)
    alt, _ = t.pair(elsewhere, "android", "attendance")
    path = "/portals/" + t.site
    kiosk_path = path + "/kiosk"
    t.device.post("apply", {"kind": "room"}, 403)
    assert d.post("apply", {"kind": "room"})["action"] == "closed"
    key = portal(t)
    assert d.post("apply", {"kind": "room"})["action"] == "closed"
    result = t.admin("PUT", kiosk_path, {"enabled": True})
    assert result["kiosk_enabled"] and result["key"] == key
    assert alt.post("apply", {"kind": "room"})["action"] == "closed"
    d.post("apply", {"kind": "room", "site_id": elsewhere}, 422)
    d.post("apply", {"kind": "room", "action": "approve"}, 422)
    nonce = str(uuid4())
    info = d.post("apply", {"kind": "room"}, nonce=nonce)
    d.post("apply", {"kind": "room"}, nonce=nonce, status=409)
    assert info["action"] == "catalog" and info["retention_days"] == 30 and "key" not in info
    assert [x["id"] for x in info["resources"]] == [venue]
    form = application(t, "room", venue)
    form.pop("site_id")
    d.post("apply", {"kind": "item", "submission": form}, 422)
    assert (
        d.post("apply", {"kind": "room", "submission": {**form, "resource_id": other}})["action"]
        == "rejected"
    )
    request = {"kind": "room", "submission": form}
    row = d.post("apply", request)
    assert row["action"] == "submitted" and row["receipt"]["state"] == "pending"
    assert "contact" not in row["receipt"] and "name" not in row["receipt"]
    assert d.post("apply", request)["receipt"] == row["receipt"]
    apply(t, "receipt", {"key": key, "nonce": form["nonce"]}, 404)
    second, _ = t.pair(t.site, "ipados", "reservation")
    assert second.post("apply", request)["action"] == "rejected"
    result = t.admin("GET", "/applications")
    assert result["total"] == 1 and result["items"][0]["source"] == "kiosk"
    action(t, row["receipt"]["id"], "approve")
    form["nonce"] = "ab" * 32
    conflict = second.post("apply", request)
    assert conflict["action"] == "rejected" and "대관" in conflict["reason"]
    portal(t, enabled=False)
    info = d.post("apply", {"kind": "visitor"})
    assert info["action"] == "catalog" and not info["resources"]
    assert not t.admin("PUT", kiosk_path, {"enabled": False})["kiosk_enabled"]
    assert d.post("apply", request)["action"] == "closed"


def test_intake_paging_without_opening_external_links(trial):
    t = trial
    d, _ = t.pair(t.site, "android", "attendance")
    path = "/portals/" + t.site + "/kiosk"
    assert t.admin("PUT", path, {"enabled": True})["key"] is None
    ids = {resource(t, "item", 3, "가상 물품 " + str(i)) for i in range(74)}
    first = d.post("apply", {"kind": "item"})
    assert len(first["resources"]) == 72 and first["more"]
    last = d.post("apply", {"kind": "item", "after": first["resources"][-1]["id"]})
    assert len(last["resources"]) == 2 and not last["more"]
    assert {r["id"] for r in first["resources"] + last["resources"]} == ids
    for kind in ["item", "visitor"]:
        data = application(t, kind, next(iter(ids)) if kind == "item" else None)
        data.pop("site_id")
        result = d.post("apply", {"kind": kind, "submission": data})
        assert result["action"] == "submitted"
    t.admin("PUT", "/sites/" + t.site, {"name": "본사", "enabled": False})
    assert d.post("apply", {"kind": "visitor"})["action"] == "closed"


def test_disabled_site_must_explicitly_reopen_front_desk(trial):
    t = trial
    site = t.admin("POST", "/sites", {"name": "행사장"}, 201)["id"]
    path = "/portals/" + site
    assert t.admin("PUT", path + "/kiosk", {"enabled": True})["kiosk_enabled"]
    for enabled in (False, True):
        t.admin("PUT", "/sites/" + site, {"enabled": enabled, "name": "행사장"})
        assert not t.admin("GET", path)["kiosk_enabled"]
