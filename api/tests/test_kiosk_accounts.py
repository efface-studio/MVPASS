"""Kiosk accounts bootstrap existing signed requests. No live credentials or devices."""

import os
import secrets
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from uuid import UUID

import psycopg
import pytest
from fastapi.testclient import TestClient

from facepass import device_server
from facepass.db import bind
from facepass.main import create_app
from facepass.manage import create_admin
from facepass.security import b64
from tests.support import SYNC, Terminal, Trial

HOST = "devices.mvpass.kr"
URL = "https://" + HOST
LOGIN = "/v1/device/kiosk-login"
CREATE = "/devices/accounts"


@pytest.fixture
def app(trial, monkeypatch):
    cfg = replace(trial.cfg, device_origin=URL)
    monkeypatch.setattr(device_server, "_device", create_app(cfg, devices_only=True))
    with TestClient(device_server.gateway, base_url="http://" + HOST) as client:
        client.headers["x-forwarded-proto"] = "https"
        yield client


def new(t, slug="lobby", platform="android"):
    return {
        "name": "1층 입구",
        "site_id": t.site,
        "platform": platform,
        "account": {"login": slug, "password": secrets.token_urlsafe(20)},
    }


def issue(t, data):
    created = t.admin("POST", CREATE, data, 201)
    login = t.slug + "." + data["account"]["login"]
    assert set(created) == {"device_id", "kiosk_login"} and created["kiosk_login"] == login
    return created["device_id"], dict(data["account"], login=login, platform=data["platform"])


def sign_in(client, data, status=200):
    response = client.post(LOGIN, json=data)
    assert response.status_code == status and "no-store" in response.headers["cache-control"]
    assert data["password"] not in response.text and "set-cookie" not in response.headers
    return response.json()


def device(app, t, invite, platform="android"):
    unit = Terminal(app, t.cfg, t.org, invite["device_id"], platform)
    return unit, {"code": invite["code"], "public_key": b64(unit.point), "platform": platform}


@pytest.mark.parametrize("platform", ["android", "ios", "ipados", "windows"])
def test_account_connects_one_installation_and_syncs_contract(trial, app, platform):
    t = trial
    data = new(t, platform=platform)
    identity, credentials = issue(t, data)
    assert t.admin("GET", "/me")["slug"] == t.slug
    t.admin("POST", CREATE, data, 409)
    t.admin("POST", f"/devices/{identity}/command", {"command": "reissue"}, 409)
    devices = t.admin("GET", "/devices")
    assert len(devices) == 2
    assert data["account"]["password"] not in str(devices) and "password_hash" not in str(devices)
    assert (
        next(row for row in devices if row["id"] == identity)["kiosk_login"] == credentials["login"]
    )
    invite = sign_in(app, credentials)
    assert invite["url"] == URL and invite["org_id"] == t.org and invite["device_id"] == identity
    unit, proof = device(app, t, invite, platform)
    assert unit.post("pair", proof)["action"] == "paired"
    unit.post("pair", proof, 401)
    sign_in(app, credentials, 409)
    services = unit.post("sync", SYNC)["services"]
    assert services["organization"] == "검증 사업부" and services["site"] == "본사"
    assert services["login"] and services["qr"] and not services["face"]
    events = {r["action"] for r in t.admin("GET", "/audit") if r["target_id"] == identity}
    assert {"device.account_created", "device.account_login", "device.paired"} <= events
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.organizations SET features=ARRAY['kiosk','member','people','qr'] WHERE id=%s",
            (t.org,),
        )
    updated = unit.post("sync", SYNC)["services"]
    assert updated["qr"] and not updated["login"] and not updated["kinds"]
    assert not updated["clubs"] and not updated["frontdesk"]
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute("UPDATE fp.organizations SET features=ARRAY['people'] WHERE id=%s", (t.org,))
    assert unit.post("sync", SYNC)["action"] == "blocked"
    unit.post("branding", {"revision": 0}, 403)
    sign_in(app, credentials, 401)


def test_login_denies_web_wrong_site_and_credentials_traces_nothing(trial, app):
    t = trial
    data = new(t)
    identity, credentials = issue(t, data)
    for headers in ({"origin": URL}, {"cookie": "x=1"}, {"host": "example.org"}):
        assert app.post(LOGIN, json=credentials, headers=headers).status_code == 404
    assert t.http.post(LOGIN, json=credentials).status_code == 403
    assert app.post(LOGIN + "?unexpected=true", json=credentials).status_code == 404
    sign_in(app, dict(credentials, login="lobby"), 422)
    sign_in(app, dict(credentials, platform="ios"), 412)
    wrong = dict(credentials, password=secrets.token_urlsafe(20))
    error = sign_in(app, dict(credentials, login="absent.lobby"), 401)
    for _ in range(8):
        assert sign_in(app, wrong, 401) == error
    sign_in(app, credentials, 429)
    account = dict(data["account"], password=secrets.token_urlsafe(20))
    t.admin("PUT", f"/devices/{identity}/account", account)
    sign_in(app, credentials, 401)
    credentials.update(password=account["password"])
    ticket = sign_in(app, credentials)
    t.admin("PUT", f"/sites/{t.site}", {"name": "본사", "enabled": False})
    sign_in(app, credentials, 401)
    unit, proof = device(app, t, ticket)
    unit.post("pair", proof, 401)


def test_account_transfer_preserves_evidence_and_retires_old_key(trial, app):
    t = trial
    data = new(t)
    identity, credentials = issue(t, data)
    old, proof = device(app, t, sign_in(app, credentials))
    old.post("pair", proof)
    path = f"/devices/{identity}"
    t.admin("POST", path + "/command", {"command": "block"})
    assert old.post("sync", SYNC)["action"] == "blocked"
    sign_in(app, credentials, 409)
    t.admin("POST", path + "/command", {"command": "resume"})
    replacement = dict(data["account"], password=secrets.token_urlsafe(22), platform="windows")
    t.admin("POST", path + "/replace", dict(replacement, login="another"), 409)
    t.admin("POST", path + "/replace", dict(replacement, password=credentials["password"]), 422)
    assert "services" in old.post("sync", SYNC)
    result = t.admin("POST", path + "/replace", replacement, 201)
    assert result["device_id"] != identity and result["kiosk_login"] == credentials["login"]
    assert old.post("sync", SYNC)["action"] == "wipe"
    old.post("branding", {"revision": 0}, 403)
    t.admin("POST", path + "/command", {"command": "resume"}, 409)
    sign_in(app, credentials, 401)
    credentials.update(platform="windows", password=replacement["password"])
    current, proof = device(app, t, sign_in(app, credentials), "windows")
    assert current.id == result["device_id"]
    current.post("pair", proof)
    assert "services" in current.post("sync", SYNC)
    previous = next(row for row in t.admin("GET", "/devices") if row["id"] == identity)
    assert previous["state"] == "wipe" and previous["kiosk_login"] == credentials["login"]
    old.post("wipe", {})
    old.post("sync", SYNC, 401)
    t.admin("POST", f"/devices/{current.id}/command", {"command": "wipe"})
    sign_in(app, credentials, 401)


def test_old_device_keeps_working_until_admin_replaces_it(trial, app):
    t = trial
    account = new(t)["account"]
    path = f"/devices/{t.device.id}"
    result = t.admin("PUT", path + "/account", account)
    assert t.device.post("sync", SYNC)["action"] == "pending"
    sign_in(app, dict(account, login=result["kiosk_login"], platform="android"), 409)
    t.admin("POST", path + "/replace", dict(account, platform="windows"), 422)
    assert t.device.post("sync", SYNC)["action"] == "pending"
    legacy = t.admin(
        "POST", "/devices", {"name": "기존", "site_id": t.site, "platform": "android"}, 201
    )
    unit, proof = device(app, t, legacy)
    account = dict(account, login="second")
    result = t.admin("PUT", f"/devices/{unit.id}/account", account)
    unit.post("pair", proof, 401)
    credentials = dict(account, login=result["kiosk_login"], platform="android")
    ticket = sign_in(app, credentials)
    changed = dict(account, password=secrets.token_urlsafe(20))
    t.admin("PUT", f"/devices/{unit.id}/account", changed)
    unit, proof = device(app, t, ticket)
    unit.post("pair", proof, 401)
    sign_in(app, credentials, 401)
    invite = sign_in(app, dict(credentials, password=changed["password"]))
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.device_credentials SET pairing_until=now()-interval '1 second' WHERE device_id=%s",
            (unit.id,),
        )
    unit, proof = device(app, t, invite)
    unit.post("pair", proof, 401)


def test_simultaneous_pairing_selects_exactly_one_key(trial, app):
    t = trial
    identity, credentials = issue(t, new(t))
    invite = sign_in(app, credentials)

    def pair(_):
        one, body = device(app, t, invite)
        path, headers, raw = one.request("pair", body)
        return app.post(path, headers=headers, content=raw).status_code

    with ThreadPoolExecutor(max_workers=2) as workers:
        assert sorted(workers.map(pair, range(2))) == [200, 401]
    assert (
        len(
            [
                r
                for r in t.admin("GET", "/audit")
                if r["action"] == "device.paired" and r["target_id"] == identity
            ]
        )
        == 1
    )


def test_accounts_are_isolated_by_tenant_site_and_role(trial, app):
    t = trial
    identity, credentials = issue(t, new(t))
    second = t.admin("POST", "/sites", {"name": "분관"}, 201)["id"]
    password = secrets.token_urlsafe(20)
    create_admin(t.slug, "manager", password, "manager", UUID(second))
    create_admin(t.slug, "viewer", password, "auditor", UUID(t.site))
    t.login("viewer", password)
    t.admin("POST", CREATE, new(t), 403)
    t.admin("PUT", f"/devices/{identity}/account", new(t)["account"], 403)
    t.login("manager", password)
    assert not t.admin("GET", "/devices")
    t.admin("POST", CREATE, new(t), 403)
    t.admin("PUT", f"/devices/{identity}/account", new(t)["account"], 404)
    t.admin("POST", CREATE, dict(new(t, "hall"), site_id=second), 201)
    other = Trial(t.http, t.cfg, t.authority)
    other_id, other_login = issue(other, new(other))
    other.admin("PUT", f"/devices/{identity}/account", new(other)["account"], 404)
    sign_in(app, dict(credentials, login=other_login["login"]), 401)
    assert sign_in(app, other_login)["device_id"] == other_id
    assert sign_in(app, credentials)["device_id"] == identity
    with psycopg.connect(t.cfg.database) as db:
        assert not db.execute("SELECT 1 FROM fp.kiosk_accounts").fetchall()
        bind(db, UUID(t.org), UUID(second))
        assert db.execute("SELECT login FROM fp.kiosk_accounts").fetchall() == [("hall",)]


def test_password_id_and_malformed_request_are_rejected_without_partial_creation(trial):
    t = trial
    data = new(t)
    for bad in (
        {"login": "two.dots"},
        {"login": "bad id"},
        {"password": secrets.token_urlsafe(3)},
        {"password": "\n" + secrets.token_urlsafe(12)},
    ):
        t.admin("POST", CREATE, dict(data, account={**data["account"], **bad}), 422)
    assert len(t.admin("GET", "/devices")) == 1
