"""All identifiers, accounts and secrets are ephemeral and local to the test database."""

import os
import secrets
from uuid import uuid4

import psycopg
import pytest

from facepass import auth, members, platform_console
from facepass.manage import create_operator, operator_recovery
from tests.support import ADMIN
from tests.test_platform_console import BASE
from tests.test_web_members import Browser


def operator(t):
    if not os.getenv("FP_CONTROL_URL"):
        pytest.skip("운영자 테스트 DB 필요")
    args = dict(login="operator-" + secrets.token_hex(8), password=secrets.token_urlsafe(20))
    create_operator(**args)
    return args


def sign(t, area, data, expected=200):
    r = t.http.post(area + "/login", json=data)
    assert r.status_code == expected, r.status_code
    return {"X-CSRF": r.json()["csrf"]} if expected == 200 else {}


@pytest.mark.parametrize("scope", ["admin", "platform", "member"])
def test_browser_management(trial, scope):
    t = trial
    http = t.http
    headers = {}
    if scope == "platform":
        credentials = operator(t)
        key = platform_console.COOKIE
    elif scope == "member":
        web = Browser(t).active()
        credentials = web.auth
        headers = {"x-organization": t.slug}
        key = members.COOKIE
    else:
        credentials = dict(organization=t.slug, login="owner", password=t.password)
        key = auth.COOKIE
    area = "/v1/" + scope
    path = area + "/account/sessions"
    devices = []
    for _ in range(3):
        if devices and key in http.cookies:
            del http.cookies[key]
        result = http.post(
            area + "/login",
            json=credentials,
            headers={**headers, "User-Agent": "Windows Chrome/121 unknown-raw-detail"},
        )
        assert result.status_code == 200
        devices.append(
            (
                {
                    **headers,
                    "cookie": key + "=" + http.cookies[key],
                    "X-CSRF": result.json()["csrf"],
                },
                result.json()["expires_at"],
            )
        )
    refs = []
    for h, _ in devices:
        result = http.get(path, headers=h)
        assert result.status_code == 200, result.status_code
        rows = result.json()
        assert len(rows) == 3
        assert "digest" not in result.text and "unknown-raw-detail" not in result.text
        (current,) = [r for r in rows if r["current"]]
        assert current["client"] == "Windows · Chrome"
        assert current["last_seen_at"] and current["started"] and current["expires_at"]
        refs.append(path + "/" + current["handle"])
    assert len(set(refs)) == 3
    first = devices[0][0]
    assert http.delete(refs[0], headers=first).status_code == 409
    assert http.delete(path + "/" + str(uuid4()), headers=first).status_code == 404
    assert http.delete(refs[1], headers={**first, "X-CSRF": "bad"}).status_code == 403
    assert http.delete(refs[1], headers=first).status_code == 204
    assert [http.get(area + "/me", headers=h).status_code for h, _ in devices] == [200, 401, 200]


def manager(t):
    creds = operator(t)
    url = BASE + "/organizations/" + t.org
    authn = sign(t, BASE, creds)

    def change(expected=200, **data):
        org = t.http.get(url).json()["organization"]
        r = t.http.post(
            url + "/staff-codes",
            headers=authn,
            json={
                "revision": org["revision"],
                "verified": True,
                "current": creds["password"],
                **data,
            },
        )
        assert r.status_code == expected, (data.get("action"), r.status_code)
        return r.json() if expected == 200 else None

    return creds, url, change


def test_invite_scope_reset_and_auditor_self_service(trial):
    t = trial
    op, url, change = manager(t)
    http = t.http
    people = url + "/administrators"
    pending = url + "/staff-codes"
    rotate = ADMIN + "/account/password"
    invite = dict(action="invite", role="auditor", site_id=t.site, login="events")
    change(403, **invite, current=secrets.token_urlsafe(18))
    change(422, **{**invite, "site_id": str(uuid4())})
    code = change(**invite)["code"]
    listing = http.get(pending).json()
    assert len(listing) == 1 and code not in str(listing)
    old = dict(login="events", organization=t.slug, password=secrets.token_urlsafe(24))

    def claim(expected, **args):
        r = http.post(ADMIN + "/activate", json={**old, "code": code, **args})
        assert r.status_code == expected, r.status_code

    claim(400, organization=t.slug + "-wrong")
    claim(400, login="owner")
    claim(204)
    claim(400)
    assert not http.get(pending).json()
    editor = sign(t, ADMIN, old)
    assert http.get(ADMIN + "/me").json()["site_id"] == t.site
    assert http.post(ADMIN + "/sites", headers=editor, json={"name": "숨김"}).status_code == 403
    fresh = secrets.token_urlsafe(24)
    assert (
        http.put(
            rotate, headers=editor, json={"current": fresh, "password": fresh + "a"}
        ).status_code
        == 403
    )
    assert (
        http.put(
            rotate, headers=editor, json={"current": old["password"], "password": fresh}
        ).status_code
        == 204
    )
    assert http.get(ADMIN + "/me").status_code == 401
    sign(t, ADMIN, old, 401)
    sign(t, ADMIN, {**old, "password": fresh})
    accounts = {a["login"]: a["id"] for a in http.get(people).json()["admins"]}
    change(
        409, action="role", target=accounts["owner"], login="owner", role="manager", site_id=t.site
    )
    change(action="role", target=accounts["events"], login="events", role="manager", site_id=t.site)
    assert http.get(ADMIN + "/me").status_code == 401
    sign(t, ADMIN, {**old, "password": fresh})
    assert http.get(ADMIN + "/me").json()["role"] == "manager"
    params = dict(action="recovery", target=accounts["events"], login="events")
    code = change(**params)["code"]
    change(action="revoke", target=http.get(pending).json()[0]["id"], login="events")
    claim(400)
    code = change(**params)["code"]
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE control.staff_codes SET expires_at=now()-interval '1 second' WHERE org_id=%s",
            (t.org,),
        )
    claim(400)
    code = change(**params)["code"]
    claim(204)
    assert http.get(ADMIN + "/me").status_code == 401
    sign(t, ADMIN, old)
    assert http.get(BASE + "/me").status_code == 200
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        records = db.execute(
            "SELECT action FROM control.changes WHERE org_id=%s", (t.org,)
        ).fetchall()
        role_change = db.execute(
            "SELECT snapshot->>'subject' FROM control.changes WHERE org_id=%s AND action='admin.role'",
            (t.org,),
        ).fetchone()[0]
        assert all(item in role_change for item in ("events", "사업장 관리자", "조회 담당자"))
        assert {
            "admin.invite",
            "admin.joined",
            "admin.role",
            "admin.recovered",
            "admin.revoke_code",
        } <= {v[0] for v in records}


def test_rescue_retires_sessions_and_codes(trial):
    t = trial
    creds, url, change = manager(t)
    code = change(action="invite", role="owner", login="backup")["code"]
    new = dict(login=creds["login"], password=secrets.token_urlsafe(22))
    restore = operator_recovery(new["login"])
    body = {**new, "code": restore}
    assert t.http.post(BASE + "/activate", json={**body, "code": restore + "x"}).status_code == 400
    assert t.http.post(BASE + "/activate", json=body).status_code == 204
    assert t.http.post(BASE + "/activate", json=body).status_code == 400
    assert t.http.get(BASE + "/me").status_code == 401
    sign(t, BASE, creds, 401)
    sign(t, BASE, new)
    assert not t.http.get(url + "/staff-codes").json()
    assert (
        t.http.post(
            ADMIN + "/activate",
            json=dict(
                organization=t.slug, login="backup", password=secrets.token_urlsafe(20), code=code
            ),
        ).status_code
        == 400
    )
