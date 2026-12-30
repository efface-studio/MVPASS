"""Operator and tenant authentication share tasks, never sessions or data."""

import os
from dataclasses import replace
from uuid import uuid4

import psycopg
import pytest
from fastapi.routing import iter_route_contexts

from facepass.main import create_app
from facepass.security import epoch
from facepass.workspace import PREFIX
from tests.support import ADMIN, Trial
from tests.test_install import configured, open_link
from tests.test_platform_console import BASE, staff
from tests.test_visits import make_service, mint

pytestmark = pytest.mark.skipif(
    not os.getenv("FP_CONTROL_URL"), reason="운영자 전용 테스트 DB 접속 설정 필요"
)


def path(org):
    return PREFIX.format(workspace_org=org)


def enter(t, headers):
    r = t.http.post(path(t.org), headers=headers, json={})
    assert r.status_code == 200
    assert "set-cookie" not in r.headers
    session = r.json()
    assert session["org_id"] == t.org and session["platform"] and session["role"] == "owner"
    assert session["site_id"] is None
    return {**headers, "x-workspace": session["csrf"]}


def test_every_organization_workflow_but_not_tenant_auth_or_device_routes():
    routes = list(iter_route_contexts(create_app().routes))
    tenant = {
        (r.path.removeprefix(ADMIN), m, r.endpoint)
        for r in routes
        if r.path.startswith(ADMIN + "/")
        and r.path not in {ADMIN + "/login", ADMIN + "/logout", ADMIN + "/activate"}
        for m in r.methods
    }
    shared = {
        (r.path.removeprefix(PREFIX), m, r.endpoint)
        for r in routes
        if r.path.startswith(PREFIX + "/")
        for m in r.methods
    }
    assert shared == tenant and len(shared) >= 110
    assert all(
        not r.path.startswith(PREFIX)
        for r in iter_route_contexts(create_app(devices_only=True).routes)
    )


def test_workspace_is_an_explicit_tenant_and_session_bound_request(trial):
    t, h = trial, trial.http
    root = path(t.org)
    assert h.post(root, json={}).status_code == 401
    assert h.get(root + "/people").status_code == 401
    op = staff(t)
    assert h.post(root, json={}).status_code == 403
    assert (
        h.post(root, json={}, headers={**op, "origin": "https://other.invalid"}).status_code == 403
    )
    assert h.post(path(uuid4()), json={}, headers=op).status_code == 404
    assert h.get(root + "/people", headers=op).status_code == 403
    first = enter(t, op)
    assert h.get(root + "/me", headers=first).json()["csrf"] == first["x-workspace"]
    assert h.get(root + "/menu-counts", headers=op).status_code == 403
    assert h.get(root + "/menu-counts", headers=first).json() == t.admin("GET", "/menu-counts")
    assert h.get(root + "/people", headers=op).status_code == 403
    assert h.get(root + "/people", headers={**op, "x-workspace": "invalid"}).status_code == 403
    assert (
        h.post(
            root + "/sites", headers={**first, "x-csrf": "invalid"}, json={"name": "차단"}
        ).status_code
        == 403
    )
    assert (
        h.post(
            root + "/sites",
            headers={**first, "origin": "https://other.invalid"},
            json={"name": "차단"},
        ).status_code
        == 403
    )
    assert h.post(root + "/login", json={}, headers=first).status_code == 404
    assert h.post(root + "/logout", json={}, headers=first).status_code == 404
    other = Trial(h, t.cfg, t.authority)
    second = enter(other, op)
    assert second["x-workspace"] != first["x-workspace"]
    assert h.get(path(other.org) + "/people", headers=first).status_code == 403
    assert h.get(root + "/people", headers=second).status_code == 403
    assert h.get(root + "/people", headers=first).json()["items"][0]["id"] == t.person
    assert (
        h.get(path(other.org) + "/people", headers=second).json()["items"][0]["id"] == other.person
    )
    assert h.delete(root + "/people/" + other.person, headers=first).status_code == 404
    assert h.get(ADMIN + "/me", headers=first).json()["org_id"] == other.org
    assert h.post(BASE + "/logout", json={}, headers=op).status_code == 204
    assert h.get(root + "/people", headers=first).status_code == 401
    assert h.get(ADMIN + "/me").json()["org_id"] == other.org
    replacement = staff(t)
    enter(t, replacement)
    assert h.get(root + "/people", headers=first).status_code == 403


def test_manage_user_and_check_in_as_named_operator(trial):
    t, h = trial, trial.http
    op = staff(t)
    operator = h.get(BASE + "/me").json()["login"]
    root = path(t.org)
    headers = enter(t, op)
    person = {"employee_no": "WS-001", "name": "업무 시험", "affiliation": "검증 부서"}
    r = h.post(
        root + "/people",
        headers=headers,
        json={
            **person,
            "site_id": t.site,
            "permission": t.permission,
        },
    )
    assert r.status_code == 201
    ref = r.json()["id"]
    assert t.admin("GET", "/people?q=WS-001")["items"][0]["name"] == person["name"]
    for enabled in (False, True):
        r = h.put(root + "/people/" + ref, headers=headers, json={**person, "enabled": enabled})
        assert r.status_code == 200
        data = h.get(root + "/people?q=WS-001", headers=headers).json()["items"][0]
        assert data["enabled"] == enabled
        assert "password_hash" not in data and "template" not in data
    claim = {"user_id": ref, "site_id": t.site}
    now = epoch()
    booking = h.post(
        root + "/reservations",
        headers=headers,
        json={**claim, "starts": now + 600, "ends": now + 1500, "service": "검증 수업"},
    )
    assert booking.status_code == 201
    assert (
        h.delete(root + "/reservations/" + booking.json()["id"], headers=headers).status_code == 204
    )
    check = h.post(root + "/visits", headers=headers, json={**claim, "confirmed": True})
    assert check.status_code == 201 and check.json()["result"] == "attended"
    assert (
        h.post(root + "/visits", headers=headers, json={**claim, "confirmed": True}).status_code
        == 409
    )
    visit = t.admin("GET", "/visits")["items"][0]
    assert visit["user_id"] == ref and "platform_actor_id" not in visit
    export = h.get(root + "/visits.xlsx", headers=headers)
    assert export.status_code == 200 and export.content.startswith(b"PK")
    assert h.delete(root + "/people/" + ref, headers=headers).status_code == 204
    assert t.admin("GET", "/people?q=WS-001")["total"] == 0
    changes = h.get(BASE + "/changes", params={"org_id": t.org, "category": "workspace"}).json()[
        "items"
    ]
    operations = [e["snapshot"]["workspace"] for e in changes if e["snapshot"]]
    assert operations.count("operator.attended") == 1
    assert all(e["action"] in {"workspace.opened", "workspace.action"} for e in changes)
    assert sum(e["action"] == "workspace.opened" for e in changes) == 1
    assert {
        "person.created",
        "person.updated",
        "person.deleted",
        "reservation.created",
        "reservation.canceled",
    }.issubset(operations)
    assert all(e["login"] == operator for e in changes)
    assert all(value not in str(changes) for value in person.values())
    entries = t.admin("GET", "/audit")
    event = next(e for e in entries if e["target_id"] == ref and e["action"] == "person.created")
    assert event["platform_actor"] and operator not in str(entries)
    assert any(e["snapshot"] and e["snapshot"]["audit_id"] == event["id"] for e in changes)
    # A tenant operation after releasing the pooled connection must stay local.
    t.admin("POST", "/sites", {"name": "기관 관리자 업무"}, 201)
    result = h.get(BASE + "/changes", params={"org_id": t.org, "category": "workspace"})
    assert result.json()["items"] == changes


def test_workspace_issuer_is_not_a_tenant_admin(trial):
    t = configured(make_service(trial))
    h = t.http
    op = staff(t)
    root = path(t.org)
    headers = enter(t, op)
    device = root + "/devices/" + t.device.id + "/operator-key"

    def issue():
        row = h.post(device, headers=headers, json={"valid_until": epoch() + 3600})
        assert row.status_code == 201
        return row.json()["key"]

    code = issue()
    grant = t.device.post("operator", {"key": code})
    assert grant["action"] == "unlocked"
    assert (
        t.device.post(
            "register", {"name": "발급 시험", "affiliation": "검증", "grant": grant["grant"]}
        )["action"]
        == "registered"
    )
    assert t.device.post("operator", {"key": mint(t)})["action"] == "unlocked"
    code = issue()
    result = h.post(root + "/install", headers=headers, json={"platform": "android", "minutes": 15})
    assert result.status_code == 201
    link = result.json()
    open_link(t, link)
    assert t.admin("GET", "/install")["links"][0]["issuer"] == "서비스 운영자"
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        assert (
            db.execute("SELECT count(*) FROM fp.admins WHERE org_id=%s", (t.org,)).fetchone()[0]
            == 1
        )
        db.execute(
            "UPDATE control.operators SET enabled=false WHERE login=%s",
            (h.get(BASE + "/me").json()["login"],),
        )
    assert h.get(root + "/people", headers=headers).status_code == 401
    assert t.device.post("operator", {"key": code})["action"] == "rejected"
    open_link(t, link, 404)


def test_workspace_revocation_and_host(trial):
    t, h = trial, trial.http
    op = staff(t)
    headers = enter(t, op)
    root = path(t.org)
    cfg = t.cfg
    h.app.state.settings = replace(cfg, platform_origin="https://operator.invalid")
    assert h.get(root + "/people", headers=headers).status_code == 404
    h.app.state.settings = cfg
    org = BASE + "/organizations/" + t.org
    revision = h.get(org).json()["organization"]["revision"]
    assert h.post(org + "/logout", json={"revision": revision}, headers=op).status_code == 200
    assert h.get(root + "/people", headers=headers).status_code == 403
    new = enter(t, op)
    assert h.get(root + "/people", headers=new).status_code == 200
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute("UPDATE fp.organizations SET features=ARRAY['people'] WHERE id=%s", (t.org,))
    assert h.get(root + "/devices", headers=new).status_code == 403
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute("UPDATE fp.organizations SET enabled=false WHERE id=%s", (t.org,))
    assert h.get(root + "/people", headers=new).status_code == 403
    assert h.post(root, headers=op, json={}).status_code == 403
