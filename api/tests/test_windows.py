import base64
import json
import shutil
import subprocess
from dataclasses import replace
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from facepass.main import create_app
from facepass.security import b64, epoch
from tests.support import SYNC, Terminal
from tests.test_desk import Desk, settings
from tests.test_forms import QUESTIONS
from tests.test_kiosk_accounts import URL, issue, new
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
    assert state["services"]["face_status"] == "unsupported"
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


@pytest.mark.parametrize("by_account", [False, True])
def test_windows_compiled_client(trial, monkeypatch, by_account):
    """Exchange real signed envelopes entirely in memory, never with the public device host."""
    dll = (
        Path(__file__).resolve().parents[2]
        / "windows/MovePass.Checks/bin/Debug/net10.0/MovePass.Checks.dll"
    )
    dotnet = shutil.which("dotnet")
    if dotnet is None or not dll.is_file():
        pytest.skip("먼저 windows/MovePass.Checks를 빌드하고 .NET 10으로 실행하세요")
    t = trial
    member = Browser(t).active()
    raw = codes(monkeypatch)
    member.send("POST", "qr")
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    settings(t, guest_visits=True, groups=True, demographics=True)
    t.admin("PUT", f"/forms/{t.site}/signup", {"revision": 0, "fields": QUESTIONS})
    if by_account:
        device_id, account = issue(t, new(t, platform="windows"))
        bootstrap = {"account": account}
    else:
        config = t.admin(
            "POST",
            "/devices",
            {"site_id": t.site, "platform": "windows", "name": "창구"},
            201,
        )
        config["url"] = URL
        config.pop("tls_ca", None)
        device_id = config["device_id"]
        bootstrap = {"invite": config}
    device = "/devices/" + device_id
    states = []
    gateway = create_app(replace(t.cfg, device_origin=URL), devices_only=True)
    with (
        TestClient(gateway, base_url=URL) as service,
        subprocess.Popen(
            [dotnet, str(dll), "--pipe"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        ) as check,
    ):
        try:
            for message in check.stdout:
                data = json.loads(message)
                answer = {}
                command = data.get("command")
                if command:
                    states.append(command)
                if command == "start":
                    answer = {**bootstrap, "qr": raw[0], "auth": member.auth}
                elif command == "operator":
                    answer = t.admin(
                        "POST", device + "/operator-key", {"valid_until": epoch() + 3600}, 201
                    )
                elif command in {"block", "resume", "wipe"}:
                    t.admin("POST", device + "/command", {"command": command})
                elif command == "done":
                    pass
                else:
                    assert data["path"].startswith("/v1/device/")
                    response = service.post(
                        data["path"],
                        content=base64.b64decode(data["body"], validate=True),
                        headers={**data["headers"], "content-type": "application/json"},
                    )
                    assert response.status_code == 200, (data["path"], response.status_code)
                    answer = {"status": 200, "body": b64(response.content)}
                print(json.dumps(answer), file=check.stdin, flush=True)
            assert check.wait(timeout=15) == 0
        finally:
            if check.poll() is None:
                check.terminate()
    assert states == ["start", "operator", "block", "resume", "wipe", "done"]
    assert t.admin("GET", "/visits")["total"] == 1
    stats = t.admin("GET", "/desk-visits/" + t.site)
    assert stats["arrivals"] == 2 and stats["current"] == 0
    assert stats["participants"] == 0
