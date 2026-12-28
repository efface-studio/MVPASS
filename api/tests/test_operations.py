import os
import secrets
from dataclasses import replace
from uuid import UUID

import psycopg
import pytest

from facepass.manage import create_admin, create_operator
from tests.support import ADMIN
from tests.test_applications import application, resource
from tests.test_platform_console import BASE, login, new_customer, staff

pytestmark = pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 DB 필요")
ORG = BASE + "/organizations"


def test_service_dashboard_filters_and_settings(trial):
    t = trial
    h = staff(t)
    data = new_customer("people", "room", "online", plan="standard")
    c = t.http
    created = c.post(ORG, json=data, headers=h).json()
    url = ORG + "/" + created["id"]
    assert created["admin_hours"] == 8
    state = c.get(BASE + "/overview").json()
    assert state["total"] >= state["active"] >= 1 and state["latest"]
    assert any(r["key"] == "room" and r["active"] for r in state["features"])
    params = dict(q=data["slug"], feature="room", plan="standard")
    assert c.get(ORG, params=params).json()["items"] == [created]
    assert c.get(ORG, params={**params, "plan": "basic"}).json()["total"] == 0
    assert c.get(ORG, params={**params, "feature": "item"}).json()["total"] == 0
    settings = dict(
        advance_days=2, admin_hours=2, member_hours=12, qr_seconds=30, revision=created["revision"]
    )
    for key, value in (
        ("advance_days", 0),
        ("admin_hours", 25),
        ("member_hours", 0),
        ("qr_seconds", 500),
    ):
        assert c.put(url + "/settings", json={**settings, key: value}, headers=h).status_code == 422
    assert c.put(url + "/settings", json=settings).status_code == 403
    updated = c.put(url + "/settings", json=settings, headers=h).json()
    assert updated["revision"] == created["revision"] + 1
    assert c.put(url + "/settings", json=settings, headers=h).status_code == 409
    response = c.post(
        ADMIN + "/login",
        json={"login": data["owner"], "organization": data["slug"], "password": data["password"]},
    )
    assert "Max-Age=7200" in response.headers["set-cookie"]
    c.headers["x-csrf"] = response.json()["csrf"]
    t.site = t.admin("GET", "/sites")[0]["id"]
    ref = resource(t)
    body = application(t, "room", ref)
    body["starts"] += 3 * 86400
    body["ends"] += 3 * 86400
    t.admin("POST", "/applications", body, 422)
    assert (
        c.post(url + "/logout", json={"revision": updated["revision"]}, headers=h).status_code
        == 200
    )
    assert c.get(ADMIN + "/me").status_code == 401
    history = c.get(
        BASE + "/changes", params={"org_id": created["id"], "category": "customer"}
    ).json()
    assert [r["action"] for r in history["items"]] == ["revoked", "settings", "created"]
    assert data["password"] not in str(history)


def test_address_change_reserves_previous_label(trial):
    t = trial
    h = staff(t)
    c = t.http
    data = new_customer("people")
    org = c.post(ORG, json=data, headers=h).json()
    login(t, data)
    url = ORG + "/" + org["id"] + "/address"
    change = dict(
        previous=data["slug"], slug="센터" + secrets.token_hex(5), revision=org["revision"]
    )
    assert c.put(url, json={**change, "slug": "admin"}, headers=h).status_code == 422
    assert c.put(url, json={**change, "slug": t.slug}, headers=h).status_code == 409
    r = c.put(url, json=change, headers=h)
    assert r.status_code == 200
    assert c.get(ADMIN + "/me").status_code == 401
    assert c.post(ORG, json=data, headers=h).status_code == 409
    login(t, data, 401)
    login(t, {**data, "slug": r.json()["slug"]})
    assert c.get(ORG, params={"q": change["slug"]}).json()["items"] == [r.json()]
    assert (
        c.put(
            url,
            json={
                "previous": r.json()["slug"],
                "slug": data["slug"],
                "revision": r.json()["revision"],
            },
            headers=h,
        ).status_code
        == 200
    )


def test_previous_web_label_only_redirects_pages_to_its_current_owner(trial):
    client = trial.http
    staff_headers = staff(trial)
    old = new_customer("people")
    org = client.post(ORG, json=old, headers=staff_headers).json()
    target = "교육관" + secrets.token_hex(4)
    renamed = client.put(
        ORG + "/" + org["id"] + "/address",
        json=dict(previous=old["slug"], slug=target, revision=org["revision"]),
        headers=staff_headers,
    )
    assert renamed.status_code == 200
    domain = "mvpass.kr"
    actual = target.encode("idna").decode()
    cfg = replace(trial.cfg, origin="https://" + domain, tenant_domain=domain)
    client.app.state.settings = cfg
    client.base_url = f"https://{old['slug']}.{domain}"
    check = "/v1/tenant/check"

    def get(uri="/", method="GET"):
        return client.get(
            check,
            headers={"X-Forwarded-Uri": uri, "X-Forwarded-Method": method},
            follow_redirects=False,
        )

    blocked = get()
    assert blocked.status_code == 404 and not blocked.content
    client.app.state.settings = replace(cfg, previous_web_labels=frozenset([old["slug"]]))
    for path in ("/", "/apply", "/install", "/admin?mode=1&key=2"):
        for method in ("GET", "HEAD"):
            response = get(path, method)
            assert response.status_code == 302
            assert response.headers["location"] == f"https://{actual}.{domain}{path}"
            assert response.headers["cache-control"] == "no-store"
    for denied in ("/v1/admin/me", "//example.com/", "/admin/../", "/admin#target"):
        assert get(denied).status_code == 404
    assert get("/", "POST").status_code == 404
    assert client.get("/v1/tenant/info").status_code == 404
    client.base_url = f"https://{actual}.{domain}"
    assert get().status_code == 204
    assert client.get("/v1/tenant/info").json()["name"] == old["name"]
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute("UPDATE fp.organizations SET enabled=false WHERE id=%s", (org["id"],))
    client.base_url = f"https://{old['slug']}.{domain}"
    assert get().status_code == 404


def test_platform_can_suspend_an_admin_but_cannot_read_credentials(trial):
    t = trial
    h = staff(t)
    path = ORG + "/" + t.org + "/administrators"
    target = "manager-" + secrets.token_hex(5)
    password = secrets.token_urlsafe(14)
    create_admin(t.slug, target, password, "manager", UUID(t.site))
    t.login(target, password)
    r = t.http.get(path)
    assert r.status_code == 200 and password not in r.text and "password_hash" not in r.text
    admins = r.json()["admins"]
    owner = next(row for row in admins if row["role"] == "owner")
    manager = next(row for row in admins if row["role"] == "manager")
    assert manager["sessions"] == 1 and manager["site_name"]
    revision = t.http.get(ORG + "/" + t.org).json()["organization"]["revision"]

    def change(row, action):
        return t.http.put(
            path + "/" + row["id"], json=dict(action=action, revision=revision), headers=h
        )

    assert change(owner, "disable").status_code == 409
    assert change(manager, "disable").status_code == 200
    assert t.http.get(ADMIN + "/me").status_code == 401
    assert change(manager, "enable").status_code == 409
    revision += 1
    assert change(manager, "enable").status_code == 200
    assert t.http.get(ADMIN + "/me").status_code == 401
    t.login(target, password)
    revision += 1
    assert change(manager, "logout").status_code == 200
    assert t.http.get(ADMIN + "/me").status_code == 401
    assert (
        t.http.get(BASE + "/changes", params={"org_id": t.org, "category": "account"}).json()[
            "total"
        ]
        == 3
    )
    with psycopg.connect(os.environ["FP_CONTROL_URL"]) as conn:
        for table, field in (("fp.admins", "password_hash"), ("fp.sessions", "digest")):
            assert not conn.execute(
                "SELECT has_column_privilege(current_user,%s,%s,'SELECT')", (table, field)
            ).fetchone()[0]


def test_operator_changes_own_password_and_logs_out(trial):
    c = trial.http
    name = "owner-" + secrets.token_hex(9)
    current = secrets.token_urlsafe(21)
    create_operator(name, current)

    def signin(raw):
        return c.post(BASE + "/login", json={"login": name, "password": raw})

    h = {"x-csrf": signin(current).json()["csrf"]}
    new = secrets.token_hex(4)
    endpoint = BASE + "/account/password"
    assert c.put(endpoint, headers=h, json={"current": new, "password": current}).status_code == 403
    assert c.put(endpoint, headers=h, json={"current": current, "password": new}).status_code == 204
    assert c.get(BASE + "/me").status_code == 401
    assert signin(current).status_code == 401
    assert signin(new).status_code == 200
    events = c.get(BASE + "/changes", params={"category": "account"})
    assert (
        events.status_code == 200
        and current not in events.text
        and "operator.password" in events.text
    )
