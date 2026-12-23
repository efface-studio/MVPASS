import hashlib
import os
import secrets
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from uuid import UUID
from zipfile import ZipFile

import psycopg
import pytest
from psycopg.rows import dict_row

from facepass.db import bind
from facepass.manage import create_admin
from facepass.security import canonical, decode, epoch
from tests.support import ADMIN, SYNC, Trial, key, signed, uid, vector


def test_no_anonymous_cross_origin_or_leaked_input(trial):
    client = trial.http
    assert (
        client.post(
            ADMIN + "/sites", headers={"origin": "https://elsewhere.invalid"}, json={"name": "x"}
        ).status_code
        == 403
    )
    assert (
        client.post(ADMIN + "/sites", headers={"x-csrf": "wrong"}, json={"name": "x"}).status_code
        == 403
    )
    secret = secrets.token_urlsafe(12)
    invalid = client.post(ADMIN + "/sites", json={"name": "x", "face": secret})
    assert invalid.status_code == 422 and secret not in invalid.text
    wrong = client.post(ADMIN + "/sites", content=b"{}", headers={"content-type": "text/plain"})
    oversized = client.post(ADMIN + "/sites", json={"name": "a" * 140000})
    assert wrong.status_code == 415 and oversized.status_code == 413
    for error in (invalid, wrong, oversized):
        assert error.headers["cache-control"] == "no-store"
        assert error.headers["x-content-type-options"] == "nosniff"
        assert error.headers["referrer-policy"] == "no-referrer"
    assert client.get(ADMIN + "/me").headers["cache-control"] == "no-store"
    assert client.post(ADMIN + "/logout").status_code == 204
    assert client.get(ADMIN + "/people").status_code == 401
    body = {"organization": trial.slug, "login": "owner", "password": "incorrect"}
    for _ in range(8):
        assert client.post(ADMIN + "/login", json=body).status_code == 401
    assert client.post(ADMIN + "/login", json=body).status_code == 429


def test_tenant_and_scoped_admin(trial):
    t = trial
    second = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    t.admin(
        "POST",
        "/people",
        {
            "site_id": second,
            "employee_no": "TEST02",
            "name": "별도 인원",
            "permission": t.permission,
        },
        201,
    )
    password = secrets.token_urlsafe(18)
    create_admin(t.slug, "reader", password, "auditor", UUID(second))
    t.login("reader", password)
    assert [x["id"] for x in t.admin("GET", "/sites")] == [second]
    assert t.admin("GET", "/people")["total"] == 1
    assert t.admin("GET", "/people")["items"][0]["name"] == "별도 인원"
    assert t.admin("GET", "/devices") == []
    t.admin("GET", "/logs?site_id=" + t.site, status=403)
    t.admin("POST", "/sites", {"name": "X"}, 403)
    t.admin("GET", "/logs.xlsx", status=403)
    other = Trial(t.http, t.cfg, t.authority, platform="ipados")
    assert len(other.admin("GET", "/sites")) == 1
    other.admin("PUT", "/sites/" + t.site, {"name": "X"}, 404)
    other.admin("DELETE", "/people/" + t.person, status=404)
    other.admin("POST", f"/devices/{t.device.id}/command", {"command": "wipe"}, 404)
    assert other.admin("GET", "/people")["total"] == 1
    with psycopg.connect(t.cfg.database) as db:
        assert db.execute("SELECT count(*) FROM fp.users").fetchone()[0] == 0
        bind(db, UUID(t.org), UUID(second))
        assert db.execute("SELECT count(*) FROM fp.users").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM fp.devices").fetchone()[0] == 0
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute("UPDATE fp.access_logs SET result='denied'")


def test_proof_nonce_integrity_and_revocation(trial):
    t = trial
    t.device.post("pair", t.config, 401)
    nonce = uid()
    assert t.device.post("sync", SYNC, nonce=nonce)["action"] == "pending"
    t.device.post("sync", SYNC, 409, nonce=nonce)
    t.device.post("sync", SYNC, 401, when=epoch() - 120)
    path, headers, _ = t.device.request("sync", SYNC)
    assert (
        t.http.post(path, headers=headers, content=canonical({**SYNC, "revision": 1})).status_code
        == 401
    )
    bad = signed(key(), t.org, "model", license_ref="none", profile=t.profile)
    t.admin("POST", "/models", bad, 401)
    t.authorize()
    d = t.device
    assert d.post("sync", {**SYNC, "health": "thermal"})["action"] == "pending"
    assert d.post("sync", SYNC)["action"] == "ready"
    model = d.post("model", {"version": t.profile["version"], "kind": "pad"})
    assert hashlib.sha256(decode(model["data"])).hexdigest() == t.profile["pad_hash"]
    (t.cfg.models / (t.profile["pad_hash"] + ".tflite")).write_bytes(b"changed")
    d.post("model", {"version": t.profile["version"], "kind": "pad"}, 409)
    assert d.post("sync", {**SYNC, "app_version": "other"})["action"] == "pending"
    assert d.post("sync", SYNC)["action"] == "pending"
    t.admin("POST", f"/devices/{d.id}/command", {"command": "block"})
    assert d.post("sync", SYNC)["action"] == "blocked"
    d.post("decide", t.event(), 403)
    t.admin("POST", f"/devices/{d.id}/command", {"command": "resume"})
    assert d.post("sync", SYNC)["action"] == "pending"
    t.admin("POST", f"/devices/{d.id}/command", {"command": "wipe"})
    assert d.post("sync", SYNC)["action"] == "wipe"
    assert d.post("wipe", {})["action"] == "wiped"
    d.post("sync", SYNC, 401)


def test_enroll_replace_erase_and_delete(trial):
    t = trial
    t.authorize()
    data = t.enrollment()
    data["shots"][0]["live"] = 0.2
    t.device.post("enroll", data, 403)
    data["shots"][0]["live"] = 0.99
    data["shots"][0]["vector"] = "!" * 684
    t.device.post("enroll", data, 422)
    data["shots"][0]["vector"] = vector(0)
    assert t.device.post("enroll", data)["action"] == "enrolled"
    t.device.post("enroll", data, 409)
    t.lease = t.device.post("sync", SYNC)
    assert t.lease["people"][0]["vectors"][0] == vector(0)
    assert "name" not in t.lease["people"][0]
    assert "people" not in t.device.post("sync", {**SYNC, "revision": t.lease["revision"]})
    assert vector(0) not in t.http.get(ADMIN + "/people").text
    with psycopg.connect(t.cfg.database, row_factory=dict_row) as db:
        bind(db, UUID(t.org))
        row = db.execute("SELECT * FROM fp.face_templates").fetchone()
        assert len(row["ciphertext"]) == 1552 and decode(vector(0)) not in row["ciphertext"]
    t.enroll()
    face_path = f"/people/{t.person}/sites/{t.site}/face"
    t.admin("DELETE", face_path, status=204)
    t.lease = t.device.post("sync", SYNC)
    assert t.lease["people"] == []
    t.enroll()
    t.admin("DELETE", "/people/" + t.person, status=204)
    assert t.device.post("sync", SYNC)["people"] == []
    with psycopg.connect(t.cfg.database) as db:
        bind(db, UUID(t.org))
        assert db.execute("SELECT count(*) FROM fp.face_templates").fetchone()[0] == 0
    t.admin("DELETE", "/sites/" + t.site, status=409)


def test_online_decision_checking_and_excel(trial):
    t = trial
    t.authorize()
    assert t.device.post("decide", t.event())["action"] == "deny"
    t.enroll()
    event = t.event()
    assert t.device.post("decide", event)["action"] == "allow"
    assert t.device.post("decide", event)["reason"] == "duplicate"
    t.device.post("decide", {**event, "live": 0.01}, 409)
    for override in (
        {"score": 0.5},
        {"next": 0.97},
        {"live": 0.25},
        {"span_ms": 100},
        {"user_id": uid()},
        {"lease_id": uid()},
        {"revision": 99},
        {"mode": "offline"},
        {"at": epoch() - 45},
    ):
        assert t.device.post("decide", t.event(**override))["action"] == "deny"
    t.device.post("decide", {"id": uid(), "success": True}, 422)
    t.device.post("decide", {**t.event(), "photo": "prohibited"}, 422)
    path = f"/people/{t.person}/sites/{t.site}"
    t.admin("PUT", path, {**t.permission, "enabled": False}, 204)
    assert t.device.post("decide", t.event())["action"] == "deny"
    t.admin("PUT", "/people/" + t.person, {"employee_no": "T1", "name": "=1+1"})
    r = t.http.get(ADMIN + "/logs.xlsx?result=approved")
    assert r.status_code == 200
    with ZipFile(BytesIO(r.content)) as book:
        assert b"<f>" not in book.read("xl/worksheets/sheet1.xml")
        assert b"=1+1" in book.read("xl/sharedStrings.xml")
    assert t.admin("GET", "/logs?result=approved")["total"] == 1
    assert t.admin("GET", "/dashboard")["approved"] == 1


def test_history_uses_original_lease_no_second_open(trial):
    t = trial
    t.authorize()
    t.enroll()
    a = t.event(mode="offline")
    b = t.event()
    t.device.post("sync", SYNC)
    for _ in range(2):
        ack = t.device.post("history", {"events": [a, b]})
        assert ack["ids"] == [a["id"], b["id"]]
    assert t.device.post("decide", b)["reason"] == "duplicate"
    assert t.admin("GET", "/logs")["total"] == 2
    assert t.admin("GET", "/logs?mode=offline&result=reported")["total"] == 1
    assert t.admin("GET", "/logs?result=unconfirmed")["total"] == 1
    assert t.admin("GET", "/dashboard")["approved"] == 0
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.access_logs SET result='approved' WHERE id=%s AND org_id=%s",
            (a["id"], t.org),
        )
    t.admin("GET", "/logs", status=409)


def test_concurrent_retry_is_idempotent(trial):
    t = trial
    t.authorize()
    t.enroll()
    event = t.event()
    with ThreadPoolExecutor(max_workers=4) as pool:
        replies = list(pool.map(lambda _: t.device.post("decide", event)["action"], range(4)))
    assert replies.count("allow") == 1
    assert t.admin("GET", "/logs")["total"] == 1


def test_scoped_roster_and_cross_site_lease(trial):
    t = trial
    t.authorize()
    t.enroll()
    second = t.admin(
        "POST", "/sites", {"name": "별관", "model_version": t.profile["version"]}, 201
    )["id"]
    device, _ = t.pair(second, "ipados")
    device.post("sync", SYNC)
    t.admin("POST", f"/devices/{device.id}/integrity", t.integrity(device))
    data = device.post("sync", SYNC)
    assert data["people"] == []
    assert device.post("decide", t.event())["action"] == "deny"
    event = t.event(lease_id=data["nonce"], revision=data["revision"])
    assert device.post("decide", event)["reason"] == "forbidden"
    t.admin("DELETE", "/models/" + t.profile["version"], status=204)
    assert t.device.post("sync", SYNC)["action"] == "pending"


def test_admin_login_replaces_only_current_browser_session(trial):
    http = trial.http
    original = http.cookies["fp_session"]
    current = http.get(ADMIN + "/me").json()
    assert current["expires_at"] > epoch()
    http.cookies.clear()
    trial.login()
    previous = http.cookies["fp_session"]
    trial.login()
    assert http.get(ADMIN + "/me", headers={"cookie": "fp_session=" + previous}).status_code == 401
    assert http.get(ADMIN + "/me", headers={"cookie": "fp_session=" + original}).status_code == 200
    response = http.get(ADMIN + "/me").json()
    assert response["csrf"] != current["csrf"]
    assert response["expires_at"] > epoch()
