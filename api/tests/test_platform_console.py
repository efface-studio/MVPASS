"""MVPASS platform and customer sessions coexist but must not be interchangeable."""

import os
import secrets

import psycopg
import pytest

from facepass.features import DEFAULTS
from facepass.manage import create_admin, create_operator
from facepass.security import epoch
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
    assert epoch() < r.json()["expires_at"] <= epoch() + 7200
    return {"x-csrf": r.json()["csrf"]}


def test_operator_relogin_leaves_tenant_signed_in(trial):
    staff(trial)
    http = trial.http
    previous = http.cookies["mvpass_platform"]
    latest = staff(trial)
    assert (
        http.get(BASE + "/me", headers={"cookie": "mvpass_platform=" + previous}).status_code == 401
    )
    me = http.get(BASE + "/me").json()
    assert me["csrf"] == latest["x-csrf"]
    assert me["expires_at"] > epoch()
    assert http.get(ADMIN + "/me").status_code == 200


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


def test_face_menu_tracks_contract_separately_from_device_approval(trial):
    t = trial
    device, _ = t.pair(t.site, "ios", "attendance")
    before = device.post("sync", SYNC)
    assert before["services"]["face_status"] == "model" and not before["services"]["face"]
    assert "people" not in before and "lease_until" not in before
    assert "face_status" not in t.device.post("sync", SYNC)["services"]

    t.authorize()
    pending = device.post("sync", SYNC)
    assert pending["services"]["face_status"] == "device" and not pending["services"]["face"]
    t.admin("POST", "/devices/" + device.id + "/integrity", t.integrity(device))
    ready = device.post("sync", SYNC)
    assert ready["services"]["face"] and ready["services"]["face_status"] == "ready"

    headers = staff(t)
    url = BASE + "/organizations/" + t.org
    org = t.http.get(url).json()["organization"]
    reduced = [name for name in org["features"] if name not in ("face", "offline")]
    assert t.http.put(url, json=change(org, features=reduced), headers=headers).status_code == 200
    disabled = device.post("sync", SYNC)
    methods = disabled["services"]
    assert not methods["face"] and "face_status" not in methods
    assert methods["qr"] and methods["login"]
    assert disabled["action"] == "pending" and "people" not in disabled


def test_downgrade_and_signed_terminal(trial):
    t = trial
    head = staff(t)
    e = event(t)
    key = portal(t)
    url = BASE + "/organizations/" + t.org
    org = t.http.get(url).json()["organization"]
    assert set(org["features"]) == set(DEFAULTS)
    assert "member_profile" not in org["features"]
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


def test_separate_platform_origin(trial):
    from dataclasses import replace

    client = trial.http
    primary = trial.cfg.origin
    host = "admin.mvpass.kr"
    origin = "https://" + host
    client.app.state.settings = replace(trial.cfg, platform_origin=origin)
    credentials = {"login": "op-" + secrets.token_hex(10), "password": secrets.token_urlsafe(24)}
    create_operator(**credentials)
    assert client.get(BASE + "/me").status_code == 404
    assert client.post(BASE + "/login", json=credentials).status_code == 403
    assert (
        client.post(BASE + "/login", json=credentials, headers={"origin": origin}).status_code
        == 404
    )
    client.base_url = origin
    assert (
        client.post(BASE + "/login", json=credentials, headers={"origin": primary}).status_code
        == 403
    )
    client.headers["origin"] = origin
    r = client.post(BASE + "/login", json=credentials)
    assert r.status_code == 200
    assert "Secure" in r.headers["set-cookie"] and "Domain" not in r.headers["set-cookie"]
    assert client.get(BASE + "/me").status_code == 200
    assert (
        client.post(
            BASE + "/logout", headers={"x-csrf": r.json()["csrf"], "origin": primary}
        ).status_code
        == 403
    )
    client.base_url = primary
    assert client.get(BASE + "/me").status_code == 404


def test_automatic_customer_addresses_and_host_isolation(trial):
    from dataclasses import replace

    client = trial.http
    headers = staff(trial)
    url = BASE + "/organizations"
    first = new_customer("visitor", "online")
    second = new_customer("people", "manual")
    for blocked in ("ADMIN", "www", "a.b", "a_b", "wrong-", "-wrong", "a" * 64, "xn--invalid-"):
        r = client.post(url, json={**first, "slug": blocked}, headers=headers)
        assert r.status_code == 422
    first["slug"] = "청소년센터-" + secrets.token_hex(6)
    first_record = client.post(url, json=first, headers=headers).json()
    assert first_record["slug"] == first["slug"].encode("idna").decode("ascii")
    first["slug"] = first_record["slug"]
    second_record = client.post(url, json=second, headers=headers).json()
    assert second_record["slug"] == second["slug"]
    assert (
        client.post(
            url, json={**second, "slug": second["slug"].upper()}, headers=headers
        ).status_code
        == 409
    )
    client.app.state.settings = replace(
        trial.cfg,
        origin="https://mvpass.kr",
        tenant_domain="mvpass.kr",
        platform_origin="https://admin.mvpass.kr",
    )

    def visit(slug: str):
        origin = "https://" + (slug + "." if slug else "") + "mvpass.kr"
        client.base_url = origin
        client.headers["origin"] = origin
        return origin

    for bad in ("", "admin", "www", "test.test", "unknown-" + secrets.token_hex(10)):
        visit(bad)
        assert client.get("/v1/tenant/info").status_code == 404
        assert client.get("/v1/tenant/check").status_code == 404
    first_origin = visit(first["slug"])
    assert client.get("/v1/tenant/check").status_code == 204
    assert client.get("/v1/tenant/info").json() == {"slug": first["slug"], "name": first["name"]}
    login(trial, second, 401)
    first_session = login(trial, first)
    assert first_session["org_id"] == first_record["id"]
    cookie = client.get(ADMIN + "/me").request.headers["cookie"]
    site = trial.admin("GET", "/sites")[0]["id"]
    key = portal(trial, site)
    assert client.post("/v1/apply/catalog", json={"key": key}).status_code == 200
    visit(second["slug"])
    assert client.get(ADMIN + "/me").status_code == 401
    assert client.get(ADMIN + "/me", headers={"cookie": cookie}).status_code == 401
    assert client.post("/v1/apply/catalog", json={"key": key}).status_code == 404
    assert (
        client.post(
            ADMIN + "/login",
            json={
                "organization": second["slug"],
                "login": second["owner"],
                "password": second["password"],
            },
            headers={"origin": first_origin},
        ).status_code
        == 403
    )
    login(trial, second)
    assert client.get(ADMIN + "/me").json()["org_id"] == second_record["id"]
    visit("admin")
    operator_headers = {
        **headers,
        "cookie": "mvpass_platform=" + client.cookies.get("mvpass_platform"),
    }
    assert (
        client.put(
            url + "/" + first_record["id"],
            json=change(first_record, enabled=False),
            headers=operator_headers,
        ).status_code
        == 200
    )
    visit(first["slug"])
    assert client.get("/v1/tenant/check").status_code == 404
    assert client.get("/v1/tenant/info").status_code == 404
    assert client.get(ADMIN + "/me").status_code == 401
    visit(second["slug"])
    assert client.get("/v1/tenant/check").status_code == 204


def test_report_choices_and_customer_limits(trial):
    headers = staff(trial)
    url = BASE + "/organizations"
    org = new_customer("people", "manual", "report_pdf")
    record = trial.http.post(url, json=org, headers=headers).json()
    login(trial, org)
    get = trial.http.get
    report = ADMIN + "/performance?year=2026&quarter=4"
    assert [r["name"] for r in get(report).json()["rows"]] == ["출석 건수"]
    assert get(report + "&output=excel").status_code == 403
    assert get(report + "&output=pdf").status_code == 200
    assert get(ADMIN + "/visits.xlsx").status_code == 403
    updated = trial.http.put(
        url + "/" + record["id"],
        json=change(record, plan="standard", features=["visitor", "report_excel"]),
        headers=headers,
    )
    assert updated.status_code == 200
    assert [r["name"] for r in get(report).json()["rows"]] == ["행사 참석자"]
    assert get(report + "&output=pdf").status_code == 403
    assert get(report + "&output=excel").status_code == 200


def test_eight_character_passwords(trial):
    user = "op-" + secrets.token_hex(8)
    password = secrets.token_hex(4)
    for short in (password[:7], password[:7] + " "):
        with pytest.raises(ValueError):
            create_operator(user, short)
        with pytest.raises(ValueError):
            create_admin(trial.slug, user, short)
    create_operator(user, password)
    r = trial.http.post(BASE + "/login", json={"login": user, "password": password})
    assert r.status_code == 200
    headers = {"x-csrf": r.json()["csrf"]}
    create_admin(trial.slug, user, password)
    trial.login(user, password)
    org = new_customer("people")
    org["password"] = secrets.token_hex(4)
    create = BASE + "/organizations"
    assert (
        trial.http.post(
            create, json={**org, "password": org["password"][:7]}, headers=headers
        ).status_code
        == 422
    )
    assert trial.http.post(create, json=org, headers=headers).status_code == 201
    login(trial, org)


def test_confirmed_extras_keep_the_original_plan(trial):
    t = trial
    headers = staff(t)
    path = BASE + "/organizations"
    data = new_customer("kiosk", "people", "face", "offline", "room")
    for wrong in (
        [],
        ["face"],
        ["people", "room", "face", "offline"],
        ["face", "room", "offline", "room"],
    ):
        r = t.http.post(path, json={**data, "confirmed_extras": wrong}, headers=headers)
        assert r.status_code == 422
    data["confirmed_extras"] = ["room", "offline", "face"]
    r = t.http.post(path, json=data, headers=headers)
    assert r.status_code == 201
    row = r.json()
    assert row["plan"] == "basic"
    assert set(login(t, data)["features"]) == set(data["features"])
    path += "/" + row["id"]
    history = t.http.get(path, headers=headers).json()["history"]
    assert set(history[0]["snapshot"]["extras"]) == set(data["confirmed_extras"])
    disabled = change(row, features=["people", "room"], confirmed_extras=["room"])
    assert t.http.put(path, json=disabled, headers=headers).status_code == 200
    assert t.admin("GET", "/me")["features"] == ["people", "room"]
    t.admin("GET", "/devices", status=403)


def test_membership_is_opt_in_and_reversible_preserving_existing_accounts(trial):
    from tests.test_center_members import join
    from tests.test_web_members import options

    t = trial
    headers = staff(t)
    url = BASE + "/organizations/" + str(t.org)
    before = t.http.get(url, headers=headers).json()["organization"]
    assert "member_profile" not in before["features"]
    from facepass.service_policy import YOUTH_PRESET

    edit = change(before, features=[*before["features"], "member_profile"], plan="institution")
    edit["operations"] = YOUTH_PRESET.model_dump(mode="json")
    changed = t.http.put(url, json=edit, headers=headers)
    assert changed.status_code == 200
    after = changed.json()
    assert "member_profile" in after["features"]
    options(t)
    join(t)
    assert (
        t.http.put(
            url, json=change(after, features=before["features"]), headers=headers
        ).status_code
        == 200
    )
    assert "member_profile" not in t.admin("GET", "/me")["features"]
