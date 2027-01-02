"""Exercises only the isolated test database with synthetic sales leads."""

import os
import secrets
from dataclasses import replace
from uuid import uuid4

import psycopg
import pytest
from starlette.testclient import TestClient

from facepass.center_expiry import expire
from facepass.main import create_app
from tests.test_platform_console import staff

pytestmark = pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 DB 필요")
PUBLIC = "/v1/inquiries"
STAFF = "/v1/platform/inquiries"


def message():
    return dict(
        request_id=str(uuid4()),
        organization="햇살 테스트 센터",
        category="youth",
        name="김테스트",
        phone="02-1234-5678",
        email=f"qa+{secrets.token_hex(4)}@example.org",
        scale="100_499",
        timeline="soon",
        interests=["face", "rooms", "reports"],
        plan="institution",
        months=12,
        message="두 지점의 상담 일정을 확인하고 싶습니다.",
        language="ko",
        consent=True,
    )


def test_private_inquiry_lifecycle(trial):
    http = trial.http
    data = message()
    accepted = http.post(PUBLIC, json=data)
    assert accepted.status_code == 201
    assert accepted.headers["cache-control"] == "no-store"
    assert set(accepted.json()) == {"receipt"}
    assert http.post(PUBLIC, json=data).json() == accepted.json()
    receipt = accepted.json()["receipt"]
    search = STAFF + "?receipt=" + receipt
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as admin:
        ref, sealed = admin.execute(
            "SELECT id,details FROM control.inquiries WHERE receipt=%s", (receipt,)
        ).fetchone()
        assert all(
            data[k].encode() not in sealed for k in ("name", "email", "organization", "message")
        )
    with psycopg.connect(os.environ["FP_DATABASE_URL"]) as tenant:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            tenant.execute("SELECT details FROM control.inquiries")
    url = STAFF + "/" + str(ref)
    # The organization administrator is already signed in, but has no staff session.
    assert http.get(PUBLIC).status_code == 405
    assert http.get(search).status_code == 401
    counts = "/v1/platform/menu-counts"
    assert http.get(counts).status_code == 401
    assert http.get(url).status_code == 401
    assert http.put(url + "/status", json={"status": "closed", "revision": 1}).status_code == 401
    csrf = staff(trial)
    queue = http.get(search)
    before = http.get(counts).json()["inquiries"]
    assert before > 0
    assert queue.json()["counts"] == {"new": 1, "active": 0, "closed": 0}
    assert data["email"] not in queue.text and data["name"] not in queue.text
    assert queue.json()["items"][0]["organization"] == data["organization"]
    assert http.get(search + "&status=active").json()["items"] == []
    info = http.get(url).json()
    assert info["name"] == data["name"] and info["email"] == data["email"]
    assert info["phone"] == "0212345678" and info["consent_version"] == 1
    assert info["interests"] == data["interests"] and info["message"] == data["message"]
    assert "request_id" not in info and "details" not in info
    change = {"status": "active", "revision": 1}
    assert http.put(url + "/status", json=change).status_code == 403
    assert (
        http.put(
            url + "/status", json=change, headers={**csrf, "origin": "https://other.test"}
        ).status_code
        == 403
    )
    assert http.put(url + "/status", json=change, headers=csrf).json()["revision"] == 2
    assert http.get(counts).json()["inquiries"] == before - 1
    assert http.put(url + "/status", json=change, headers=csrf).status_code == 409
    assert http.get(search + "&status=active").json()["items"][0]["handler"]
    assert (
        http.put(
            url + "/status", json={"status": "closed", "revision": 2}, headers=csrf
        ).status_code
        == 200
    )
    closed = http.get(url)
    assert closed.json()["status"] == "closed"
    assert all(
        k not in closed.json() for k in ("email", "phone", "name", "organization", "message")
    )
    assert (
        http.put(url + "/status", json={"status": "new", "revision": 3}, headers=csrf).status_code
        == 409
    )
    assert http.post(PUBLIC, json=data).json() == accepted.json()
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as admin:
        assert admin.execute(
            "SELECT details FROM control.inquiries WHERE id=%s", (ref,)
        ).fetchone() == (None,)
        assert (
            admin.execute(
                "SELECT count(*) FROM control.inquiry_access WHERE inquiry_id=%s", (ref,)
            ).fetchone()[0]
            >= 4
        )
        admin.execute("UPDATE control.inquiries SET expires_at=now() WHERE id=%s", (ref,))
    assert http.get(url).status_code == 404
    assert http.get(search).json()["items"] == []
    expire(http.app.state.pool, http.app.state.control)
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as admin:
        assert not admin.execute("SELECT 1 FROM control.inquiries WHERE id=%s", (ref,)).fetchone()
        assert not admin.execute(
            "SELECT 1 FROM control.inquiry_access WHERE inquiry_id=%s", (ref,)
        ).fetchone()


def test_inquiry_validation_and_limits(trial):
    http = trial.http
    data = message()
    for missing in ("name", "email", "phone", "consent"):
        incomplete = {key: value for key, value in data.items() if key != missing}
        response = http.post(PUBLIC, json=incomplete)
        assert response.status_code == 422 and data["name"] not in response.text
    for key, bad in [
        ("consent", False),
        ("consent", "true"),
        ("organization", "  "),
        ("name", "\n "),
        ("email", ""),
        ("email", "qa@"),
        ("email", "a..b@example.org"),
        ("email", "a@bad-.com"),
        ("phone", ""),
        ("phone", "08"),
        ("phone", "010abcdef01"),
        ("phone", "0000000000"),
        ("timeline", ""),
        ("language", "x"),
        ("interests", []),
        ("interests", ["rooms", "rooms"]),
        ("interests", ["bad"]),
        ("months", 17),
        ("message", "  "),
        ("message", "x" * 2001),
        ("status", "closed"),
        ("name", "name\x00suffix"),
    ]:
        denied = http.post(PUBLIC, json={**data, key: bad})
        assert denied.status_code == 422 and data["email"] not in denied.text
    assert http.post(PUBLIC, headers={"origin": "https://other.test"}, json=data).status_code == 403
    assert http.post(PUBLIC, headers={"host": "tenant.test"}, json=data).status_code == 404
    assert http.post(PUBLIC, headers={"content-type": "text/plain"}, json=data).status_code == 415
    for i in range(4):
        response = http.post(
            PUBLIC, json={**data, "request_id": str(uuid4()), "message": data["message"] + str(i)}
        )
        assert response.status_code == 201
    assert http.post(PUBLIC, json=data).status_code == 429
    assert http.post(PUBLIC, json={**data, "email": "another@example.org"}).status_code == 429


def test_only_main_sites_and_platform_host(trial):
    cfg = replace(
        trial.cfg,
        origin="https://example.test",
        platform_origin="https://admin.example.test",
        tenant_domain="example.test",
    )
    with TestClient(create_app(cfg), base_url=cfg.origin) as http:
        for host in [
            "example.test",
            "www.example.test",
            "alpha.example.test",
            "admin.example.test",
        ]:
            origin = "https://" + host
            received = http.post(origin + PUBLIC, headers={"origin": origin}, json=message())
            assert received.status_code == (
                201 if host in ("example.test", "www.example.test") else 404
            )
        assert http.get(STAFF).status_code == 404
        assert http.get(cfg.platform_origin + STAFF).status_code == 401


def test_inquiry_accepts_international_names_and_numbers(trial):
    data = {
        **message(),
        "name": "李\u3000明",
        "language": "zh",
        "phone": "+86 (010) 1234-5678",
        "organization": "海岸\u00a0中心",
        "message": "申请试用系统。\n请在下午联系。",
    }
    response = trial.http.post(PUBLIC, json=data)
    assert response.status_code == 201
    staff(trial)
    row = trial.http.get(STAFF + "?receipt=" + response.json()["receipt"]).json()["items"][0]
    details = trial.http.get(STAFF + "/" + row["id"]).json()
    assert (details["name"], details["phone"], details["organization"]) == (
        "李 明",
        "+8601012345678",
        "海岸 中心",
    )
    assert details["message"] == data["message"]
