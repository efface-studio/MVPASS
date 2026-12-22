from facepass.security import b64
from tests.support import SYNC, Terminal
from tests.test_desk import Desk
from tests.test_web_members import Browser, codes


def test_windows_cannot_pair_for_other_roles_or_with_a_different_platform(trial):
    t = trial
    info = {"name": "접수 창구", "site_id": t.site, "platform": "windows"}
    for purpose in ["access", "reservation"]:
        t.admin("POST", "/devices", {**info, "purpose": purpose}, 422)
    created = t.admin("POST", "/devices", info, 201)
    d = Terminal(t.http, t.cfg, t.org, created["device_id"], "windows")
    body = {"code": created["code"], "public_key": b64(d.point)}
    d.post("pair", {**body, "platform": "ios"}, 401)
    assert d.post("pair", {**body, "platform": "windows"})["action"] == "paired"
    d.post("pair", {**body, "platform": "windows"}, 401)
    assert any(
        row["id"] == d.id and row["platform"] == "windows" for row in t.admin("GET", "/devices")
    )


def test_windows_online_attendance_desk_and_lifecycle(trial, monkeypatch):
    t = trial
    member = Browser(t).active()
    d, _ = t.pair(t.site, "windows", "attendance")
    state = d.post("sync", SYNC)
    assert state["action"] == "pending" and "people" not in state
    assert state["services"]["login"] and state["services"]["qr"]
    assert not state["services"]["face"] and not state["services"]["kinds"]
    assert d.post("member-login", member.auth)["action"] == "attended"
    raw = codes(monkeypatch)
    member.send("POST", "qr")
    assert d.post("member-qr", {"code": raw[0]})["action"] == "already_attended"
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    assert "room" in d.post("sync", SYNC)["services"]["kinds"]
    assert Desk(d, member).page["actions"]
    assert t.admin("GET", "/visits")["total"] == 1
    command = f"/devices/{d.id}/command"
    t.admin("POST", command, {"command": "block"})
    assert d.post("sync", SYNC)["action"] == "blocked"
    t.admin("POST", command, {"command": "resume"})
    assert d.post("sync", SYNC)["services"]["login"]
    t.admin("POST", command, {"command": "wipe"})
    assert d.post("sync", SYNC)["action"] == "wipe"
    assert d.post("wipe", {})["action"] == "wiped"
    d.post("sync", SYNC, 401)
