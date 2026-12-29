"""Account operations cannot share tenant credentials or grant access by stale sessions."""

import os
import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import psycopg
import pytest

from facepass.manage import create_operator
from facepass.platform_console import COOKIE
from tests.test_platform_console import BASE
from tests.test_sheets import opened
from tests.test_staff_access import sign

pytestmark = pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 DB 필요")
PATH = BASE + "/operators"


def credentials():
    return {"login": "op-" + secrets.token_hex(9), "password": secrets.token_urlsafe(24)}


def find(t, login, **criteria):
    r = t.http.get(PATH, params={"q": login, **criteria})
    assert r.status_code == 200
    assert r.headers["cache-control"] == "no-store"
    assert all(word not in r.text for word in ("password", "digest", "csrf", "code", "client"))
    return r.json()


def action(t, auth, row, op, status=200, **extras):
    response = t.http.put(
        PATH + "/" + row["id"],
        headers=auth[0],
        json={
            "current": auth[1],
            "verified": True,
            "action": op,
            "revision": row["revision"],
            **extras,
        },
    )
    assert response.status_code == status, response.status_code
    assert auth[1] not in response.text
    return response.json()


def create_manager(t):
    form = credentials()
    create_operator(**form, account_manager=True)
    return form, (sign(t, BASE, form), form["password"])


def invite(t, auth, form):
    r = t.http.post(
        PATH, headers=auth[0], json={"login": form["login"], "verified": True, "current": auth[1]}
    )
    assert r.status_code == 201
    assert r.headers["cache-control"] == "no-store" and auth[1] not in r.text
    return r.json()["code"]


def consume(t, form, code, expected=204):
    r = t.http.post(BASE + "/activate", json={**form, "code": code})
    assert r.status_code == expected and code not in r.text and form["password"] not in r.text


def test_team_invite_requires_manager_confirmation_and_is_single_use(trial):
    t = trial
    assert t.http.get(PATH).status_code == 401
    me, auth = create_manager(t)
    user = credentials()
    form = {"login": user["login"], "verified": True, "current": auth[1]}
    assert t.http.post(PATH, json=form).status_code == 403
    for flag in (False, 1, 1.0, "true"):
        assert t.http.post(PATH, json=dict(form, verified=flag), headers=auth[0]).status_code == 422
    assert (
        t.http.post(
            PATH, json=dict(form, current=secrets.token_urlsafe()), headers=auth[0]
        ).status_code
        == 403
    )
    code = invite(t, auth, user)
    assert (
        t.http.post(PATH, json=dict(form, login=form["login"].upper()), headers=auth[0]).status_code
        == 409
    )
    sign(t, BASE, user, 401)
    row = find(t, user["login"], status="invited")["items"][0]
    assert not row["self"] and row["handoff_until"] and row["role"] == "staff"
    assert not find(t, user["login"], status="active")["total"]
    action(t, auth, row, "promote", 409)
    action(t, auth, row, "revoke")
    consume(t, user, code, 400)
    action(t, auth, row, "invite", 409)
    row = find(t, user["login"], status="expired")["items"][0]
    code = action(t, auth, row, "invite")["code"]
    consume(t, user, code)
    consume(t, user, code, 400)
    other = sign(t, BASE, user)
    audit = t.http.get(BASE + "/account/activity").json()["activity"]
    assert [event["action"] for event in audit] == ["login", "operator.joined"]
    assert not find(t, user["login"])["can_manage"]
    assert t.http.get(PATH + "?excel=true").status_code == 403
    assert (
        t.http.post(PATH, json=dict(form, current=user["password"]), headers=other).status_code
        == 403
    )
    root = find(t, me["login"])["items"][0]
    action(t, (other, user["password"]), root, "disable", 403)


def test_manager_actions_revoke_sessions_and_audit_filtered_exports(trial):
    t = trial
    me, auth = create_manager(t)
    user = credentials()
    create_operator(**user)
    myself = find(t, me["login"])["items"][0]
    assert myself["self"] and myself["role"] == "manager"
    for op in ("disable", "logout", "recover", "demote"):
        action(t, auth, myself, op, 403)
    staff = sign(t, BASE, user)
    previous = t.http.cookies["mvpass_platform"]
    t.http.cookies.delete("mvpass_platform")
    auth = sign(t, BASE, me), me["password"]
    row = find(t, user["login"], connected="true", role="staff")["items"][0]
    assert row["sessions"] == 1
    action(t, auth, row, "logout")
    assert (
        t.http.get(BASE + "/me", headers={"cookie": "mvpass_platform=" + previous}).status_code
        == 401
    )
    assert not find(t, user["login"], connected="true")["total"]
    assert not find(t, user["login"], offset=25)["items"]
    assert find(t, user["login"], offset=25)["total"] == 1

    def current():
        return find(t, user["login"])["items"][0]

    action(t, auth, current(), "disable")
    assert current()["status"] == "disabled"
    sign(t, BASE, user, 401)
    action(t, auth, current(), "enable")
    assert current()["status"] == "active"
    today = datetime.now(ZoneInfo("Asia/Seoul")).date()
    action(t, auth, current(), "review", 422, review_due=today.isoformat())
    due = (today + timedelta(days=30)).isoformat()
    action(t, auth, current(), "review", review_due=due)
    assert current()["review_due"] == due
    code = action(t, auth, current(), "recover")["code"]
    action(t, auth, current(), "promote")
    consume(t, user, code, 400)
    action(t, auth, current(), "recover", 403)
    action(t, auth, current(), "demote")
    code = action(t, auth, current(), "recover")["code"]
    changed = dict(user, password=secrets.token_urlsafe(24))
    consume(t, changed, code)
    log = t.http.get(
        BASE + "/changes", params={"q": user["login"], "by": "target", "category": "account"}
    )
    assert log.status_code == 200 and "operator.team_review" in log.text and code not in log.text
    assert staff["X-CSRF"] not in log.text and previous not in log.text
    labels, n = opened(
        t.http.get(PATH, params={"q": user["login"], "excel": "true", "role": "staff"})
    )
    assert (
        n == 1
        and user["login"] in labels
        and code not in labels
        and changed["password"] not in labels
    )
    sign(t, BASE, user, 401)
    sign(t, BASE, changed)


def test_issuer_lost_authority_and_code_expired(trial):
    t = trial
    issuer, auth = create_manager(t)
    target = credentials()
    first = invite(t, auth, target)
    row = find(t, target["login"])["items"][0]
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as connection:
        connection.execute(
            "UPDATE control.team_handoffs SET expires_at=clock_timestamp() WHERE target=%s",
            (row["id"],),
        )
    consume(t, target, first, 400)
    second = action(t, auth, row, "invite")["code"]
    _, other = create_manager(t)
    action(t, other, find(t, issuer["login"])["items"][0], "demote")
    consume(t, target, second, 400)
    assert find(t, target["login"], status="expired")["total"] == 1


def test_opposite_demotions_do_not_use_stale_authority(trial):
    t = trial

    def login():
        me, (headers, secret) = create_manager(t)
        row = find(t, me["login"])["items"][0]
        return row, {**headers, "Cookie": COOKIE + "=" + t.http.cookies[COOKIE]}, secret

    a, b = login(), login()

    def demote(actor, subject):
        row = subject[0]
        res = t.http.put(
            PATH + "/" + row["id"],
            headers=actor[1],
            json={
                "verified": True,
                "current": actor[2],
                "action": "demote",
                "revision": row["revision"],
            },
        )
        return res.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [pool.submit(demote, a, b), pool.submit(demote, b, a)]
    assert sorted(f.result() for f in results) == [200, 401]
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as connection:
        count = connection.execute(
            "SELECT count(*) FROM control.operators WHERE account_manager AND id IN (%s,%s)",
            (a[0]["id"], b[0]["id"]),
        ).fetchone()[0]
    assert count == 1
