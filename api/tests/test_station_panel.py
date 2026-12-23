import secrets

from facepass import operators
from facepass.security import epoch
from tests.support import SYNC
from tests.test_desk import Desk
from tests.test_visits import make_service, mint


def test_station_pause_and_revoke(trial, monkeypatch):
    t = make_service(trial)
    d = t.device
    other = t.pair(t.site, "android", "attendance")[0]
    portal = "/portals/" + t.site + "/kiosk"
    t.admin("PUT", portal, {"enabled": True})
    activated = d.post("operator", {"key": mint(t)})
    assert activated["action"] == "unlocked"
    summary = activated["panel"]
    assert summary["site_enabled"] and not summary["paused"]
    assert summary["checks"] == summary["requests"] == 0
    assert set(summary) == {"name", "checks", "requests", "site_enabled", "paused", "face"}
    query = {"grant": activated["grant"], "action": "pause"}
    assert other.post("operator-panel", query)["action"] == "rejected"
    assert (
        d.post("operator-panel", {**query, "grant": secrets.token_urlsafe(32)})["action"]
        == "rejected"
    )
    before = d.post("sync", SYNC)["services"]
    assert before["kinds"]
    session = Desk(d)
    paused = d.post("operator-panel", query)
    assert paused["panel"]["paused"]
    assert d.post("operator-panel", query)["panel"]["paused"]
    after = d.post("sync", SYNC)["services"]
    assert after["kinds"] == [] and after["qr"] == before["qr"]
    assert other.post("sync", SYNC)["services"]["kinds"] == before["kinds"]
    d.post("desk", session.args(), 403)
    assert d.post("apply", {"kind": "room"})["action"] == "closed"
    t.admin("PUT", portal, {"enabled": False})
    query["action"] = "resume"
    resumed = d.post("operator-panel", query)["panel"]
    assert not resumed["paused"] and not resumed["site_enabled"]
    assert not d.post("sync", SYNC)["services"]["kinds"]
    t.admin("PUT", portal, {"enabled": True})
    assert d.post("sync", SYNC)["services"]["kinds"] == before["kinds"]
    t.admin("DELETE", "/devices/" + d.id + "/operator-key", {}, 204)
    assert d.post("operator-panel", query)["action"] == "rejected"
    query["grant"] = d.post("operator", {"key": mint(t)})["grant"]
    deadline = epoch() + 190
    monkeypatch.setattr(operators, "epoch", lambda: deadline)
    assert d.post("operator-panel", query)["action"] == "rejected"


def test_access_panel_cannot_register_or_reconfigure_reception(trial):
    t = make_service(trial, "access")
    d = t.device
    verified = d.post("operator", {"key": mint(t)})
    assert verified["panel"]["requests"] is None and verified["form"]["fields"] == []
    grant = verified["grant"]
    assert d.post("operator-panel", {"grant": grant, "action": "pause"})["action"] == "rejected"
    assert (
        d.post("register", {"name": "시험", "affiliation": "가상", "grant": grant})["action"]
        == "rejected"
    )
    assert d.post("operator-panel", {"grant": grant, "action": "inspect"})["action"] == "panel"
