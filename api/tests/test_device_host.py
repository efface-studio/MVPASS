from dataclasses import replace

from fastapi.testclient import TestClient

from facepass import device_server
from facepass.main import create_app
from facepass.security import b64
from tests.support import SYNC, Terminal

HOST = "devices.mvpass.kr"
URL = f"https://{HOST}"
PATH = "/v1/device/sync"


def test_device_listener(trial, monkeypatch):
    t = trial
    cfg = replace(t.cfg, device_origin=URL)
    private = create_app(cfg, devices_only=True)
    monkeypatch.setattr(device_server, "_device", private)
    with TestClient(device_server.gateway, base_url="http://" + HOST) as proxy:
        assert private.state.control is None
        assert proxy.post(PATH, json={}).status_code == 404
        proxy.headers["x-forwarded-proto"] = "https"
        for path in (
            "/v1/admin/login",
            "/v1/platform/login",
            "/healthz",
            "/v1/apply/catalog",
            "/v1/tenant/home",
            "/v1/device/sync/",
            PATH + "?token=bad",
        ):
            assert proxy.post(path, json={}).status_code == 404
        assert proxy.get(PATH).status_code == 404
        assert proxy.post(PATH, json={}).status_code == 422
        for headers in (
            {"origin": URL},
            {"host": "mvpass.kr"},
            {"cookie": "demo=1"},
            {"x-forwarded-proto": "http"},
        ):
            assert proxy.post(PATH, json={}, headers=headers).status_code == 404
        pairing = t.admin(
            "POST",
            "/devices",
            {"name": "로비", "site_id": t.site, "platform": "android", "purpose": "attendance"},
            201,
        )
        device = Terminal(proxy, cfg, t.org, pairing["device_id"])
        body = {"code": pairing["code"], "public_key": b64(device.point), "platform": "android"}
        assert device.post("pair", body)["action"] == "paired"
        device.post("pair", body, 401)
        path, headers, raw = device.request("sync", SYNC)
        assert proxy.post(path, headers=headers, content=raw + b" ").status_code == 401
        response = proxy.post(path, headers=headers, content=raw)
        device.unpack(response, "sync", headers["x-nonce"])
        assert proxy.post(path, headers=headers, content=raw).status_code == 409
        t.admin("POST", "/devices/" + device.id + "/command", {"command": "block"})
        device.post("branding", {"revision": 0}, 403)
    with TestClient(device_server.app, base_url=URL) as lan:
        assert lan.post(PATH, json={}).status_code == 422
        assert (
            lan.post(
                "http://" + HOST + PATH, json={}, headers={"x-forwarded-proto": "https"}
            ).status_code
            == 404
        )
        assert lan.get("/healthz").status_code == 404
