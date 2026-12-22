"""MVPASS platform and customer sessions coexist but must not be interchangeable."""

import os
import secrets

import psycopg
import pytest

from facepass.features import ALL
from facepass.manage import create_operator
from tests.support import ADMIN, SYNC
from tests.test_applications import (
    action,
    application,
    apply,
    portal,
    public_form,
    resource,
    submit,
)
from tests.test_forms import event

BASE = "/v1/platform"
pytestmark = pytest.mark.skipif(
    not os.getenv("FP_CONTROL_URL"), reason="운영자 전용 테스트 DB 접속 설정 필요"
)


def new_customer(*features, plan="basic"):
    return dict(
        name="기관 검증",
        slug="org-" + secrets.token_hex(10),
        owner="site-admin",
        site="본관",
        password=secrets.token_urlsafe(24),
        plan=plan,
        features=list(features),
    )


def staff(t):
    name = "op-" + secrets.token_hex(10)
    password = secrets.token_urlsafe(24)
    create_operator(name, password)
    r = t.http.post(BASE + "/login", json={"login": name, "password": password})
    assert r.status_code == 200 and password not in r.text
    assert "HttpOnly" in r.headers["set-cookie"] and "Path=/v1/platform" in r.headers["set-cookie"]
    return {"x-csrf": r.json()["csrf"]}


def change(org, **changes):
    return {**{k: org[k] for k in ("name", "plan", "enabled", "revision", "features")}, **changes}


def login(t, data, expected=200):
    r = t.http.post(
        ADMIN + "/login",
        json={"organization": data["slug"], "login": data["owner"], "password": data["password"]},
    )
    assert r.status_code == expected
    if expected == 200:
        t.http.headers["x-csrf"] = r.json()["csrf"]
        return r.json()


def test_session_separation_and_atomic_signup(trial):
    t = trial
    url = BASE + "/organizations"
    data = new_customer("visitor", "online")
    assert t.http.get(url).status_code == 401
    assert t.http.post(url, json=data).status_code == 401
    headers = staff(t)
    assert t.http.get(ADMIN + "/me").json()["org_id"] == t.org
    assert t.http.post(url, json=data).status_code == 403
    assert (
        t.http.post(
            url, json=data, headers={**headers, "origin": "https://invalid.example"}
        ).status_code
        == 403
    )
    assert (
        t.http.post(ADMIN + "/sites", json={"name": "미등록"}, headers=headers).status_code == 403
    )
    for keys in [
        [],
        ["unknown"],
        ["visitor", "visitor"],
        ["face", "people", "kiosk"],
        ["room"],
        ["online"],
        ["qr"],
    ]:
        assert t.http.post(url, json={**data, "features": keys}, headers=headers).status_code == 422
    assert t.http.get(url, params={"q": data["slug"]}).json()["total"] == 0
    denied = t.http.post(url, json={**data, "password": "short"}, headers=headers)
    assert denied.status_code == 422 and "short" not in denied.text
    response = t.http.post(url, json=data, headers=headers)
    assert response.status_code == 201, response.status_code
    org = response.json()
    assert "password" not in response.text and data["password"] not in response.text
    assert (
        t.http.post(url, json={**data, "site": "다른 사업장"}, headers=headers).status_code == 409
    )
    assert t.http.get(url, params={"q": data["slug"]}).json()["items"] == [org]
    assert login(t, data)["features"] == ["visitor", "online"]
    assert t.admin("GET", "/sites")[0]["name"] == "본관"
    assert len(t.admin("GET", "/sites")) == 1
    for path in (
        "/people",
        "/visits",
        "/visits.xlsx",
        "/audit",
        "/models",
        "/resources",
        "/reservations",
        "/devices",
        "/logs",
        "/logs.xlsx",
    ):
        t.admin("GET", path, status=403)
    t.admin("POST", "/sites", {"name": "새 사업장"}, 403)
    t.admin("GET", "/events?site_id=" + t.site, status=404)
    assert t.http.post(BASE + "/logout", json={}, headers=headers).status_code == 204
    assert t.http.get(url).status_code == 401
    assert t.admin("GET", "/me")["org_id"] == org["id"]


def test_two_customers_access_changes_and_pause(trial):
    t = trial
    headers = staff(t)
    url = BASE + "/organizations"
    first = new_customer("room", "online", plan="standard")
    second = new_customer("item", "online", plan="standard")
    a = t.http.post(url, json=first, headers=headers).json()
    b = t.http.post(url, json=second, headers=headers).json()
    assert a["id"] != b["id"]
    login(t, first)
    t.site = t.admin("GET", "/sites")[0]["id"]
    room = resource(t)
    key = portal(t)
    record = application(t, "room", room)
    submit(t, record, 422)
    record["contact"].pop("affiliation")
    ticket = submit(t, record)
    login(t, second)
    assert t.admin("GET", "/resources") == []
    t.admin(
        "POST",
        "/resources",
        {"site_id": t.site, "kind": "room", "units": 5, "name": "다른 기관"},
        403,
    )
    t.admin("GET", "/applications?kind=room", status=403)
    t.admin("GET", "/portals/" + t.site, status=404)
    assert t.admin("GET", "/applications?site_id=" + t.site)["items"] == []
    old = login(t, first)
    assert old["org_id"] == a["id"]
    url += "/" + a["id"]
    body = change(a, features=["visitor", "online"])
    updated = t.http.put(url, json=body, headers=headers)
    assert updated.status_code == 200
    assert t.http.put(url, json=body, headers=headers).status_code == 409
    assert t.admin("GET", "/me")["features"] == ["visitor", "online"]
    assert t.admin("GET", "/applications")["total"] == 0
    assert t.admin("GET", "/application-counts") == []
    t.admin("GET", "/resources", status=403)
    t.admin("POST", f"/applications/{t.site}/{ticket}/contact", {}, 403)
    action(t, ticket, "approve", 403)
    assert apply(t, "catalog", {"key": key})["kinds"] == ["visitor"]
    apply(t, "submit", public_form(t, key, "room", room), 403)
    paused = t.http.put(url, json=change(updated.json(), enabled=False), headers=headers).json()
    t.admin("GET", "/me", status=401)
    login(t, first, 401)
    apply(t, "catalog", {"key": key}, 404)
    assert (
        t.http.put(
            url, json=change(paused, enabled=True, features=["room", "online"]), headers=headers
        ).status_code
        == 200
    )
    t.admin("GET", "/me", status=401)
    login(t, first)
    assert t.admin("GET", "/resources")[0]["id"] == room
    history = t.http.get(url).json()["history"]
    assert [x["action"] for x in history] == ["resumed", "paused", "updated", "created"]
    assert first["password"] not in str(history)
    login(t, second)
    assert t.admin("GET", "/me")["features"] == ["item", "online"]


def test_downgrade_and_signed_terminal(trial):
    t = trial
    head = staff(t)
    e = event(t)
    key = portal(t)
    url = BASE + "/organizations/" + t.org
    org = t.http.get(url).json()["organization"]
    assert set(org["features"]) == set(ALL)
    t.admin("POST", "/sites", {"name": "두 번째"}, 201)
    assert t.http.put(url, json=change(org, features=["visitor"]), headers=head).status_code == 409
    assert (
        t.http.put(
            url, json=change(org, features=["multi", "visitor", "online"]), headers=head
        ).status_code
        == 200
    )
    assert t.device.post("sync", SYNC)["action"] == "blocked"
    assert t.device.post("sync", SYNC)["features"] == ["multi", "visitor", "online"]
    t.device.post("apply", {"kind": "visitor"}, 403)
    t.admin("GET", "/forms/" + t.site + "/signup", status=403)
    t.admin("POST", f"/events/{t.site}/{e['id']}/results", {}, 403)
    assert apply(t, "catalog", {"key": key})["events"][0]["fields"] == []


def test_sql_role_boundary_and_login_limit(trial):
    t = trial
    with psycopg.connect(os.environ["FP_CONTROL_URL"]) as db:
        for table in [
            "fp.users",
            "fp.applications",
            "fp.face_templates",
            "fp.admins",
            "fp.sessions",
        ]:
            assert not db.execute(
                "SELECT has_table_privilege(current_user,%s,'SELECT')", (table,)
            ).fetchone()[0]
    with psycopg.connect(os.environ["FP_DATABASE_URL"]) as db:
        assert not db.execute(
            "SELECT has_schema_privilege(current_user,'control','USAGE')"
        ).fetchone()[0]
        assert not db.execute(
            "SELECT has_table_privilege(current_user,'fp.organizations','UPDATE')"
        ).fetchone()[0]
    name = "op-" + secrets.token_hex(9)
    create_operator(name, secrets.token_urlsafe(23))
    for i in range(9):
        status = t.http.post(
            BASE + "/login", json={"login": name, "password": "invalid"}
        ).status_code
        assert status == (401 if i < 8 else 429)
