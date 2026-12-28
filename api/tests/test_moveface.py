"""MoveFace's only side effect on the face store is an explicit, consented enrollment."""

import os
import secrets
from uuid import uuid4

import psycopg
import pytest

from facepass import face_trial, terminal_members
from facepass.security import epoch
from tests.support import SYNC, vector
from tests.test_face_trial import BUILD, enable, set_sharing
from tests.test_kiosk_accounts import app as app
from tests.test_kiosk_accounts import device, issue, new, sign_in
from tests.test_visits import make_service
from tests.test_web_members import Browser

VERSION = "moveface-1.0-10"
HELLO = {"app_version": VERSION}
APP = {"client": "moveface"}


def connect(t, gateway, *, site=None, login="face"):
    data = new(t, login, "ios")
    if site:
        data["site_id"] = site
    _, credentials = issue(t, data)
    invite = sign_in(gateway, {**credentials, **APP})
    unit, proof = device(gateway, t, invite, "ios")
    assert unit.post("pair", {**proof, **APP})["client"] == "moveface"
    return unit


def permit(t, unit, *, site=None):
    trial_id = enable(t, unit, site=site, version=VERSION)
    reply = unit.post("moveface-ready", HELLO)
    assert reply["trial"] == trial_id and reply["action"] == "ready"
    assert reply["profile"] == face_trial.PROFILE and reply["app_version"] == VERSION
    assert not {"people", "lease_until", "offline_until", "tickets", "templates"} & reply.keys()
    return trial_id


def unlock(t, unit):
    key = t.admin("POST", f"/devices/{unit.id}/operator-key", {"valid_until": epoch() + 3600}, 201)[
        "key"
    ]
    response = unit.post("operator", {"key": key})
    assert response["action"] == "unlocked" and "panel" not in response
    return response["grant"]


def registration(t, unit, web, scope):
    grant = unlock(t, unit)
    result = unit.post("moveface-member", dict(trial=scope, grant=grant, **web.auth))
    assert result["action"] == "verified"
    return dict(
        trial=scope,
        grant=grant,
        member=result["grant"],
        ref=str(uuid4()),
        version=2,
        profile=face_trial.PROFILE,
        sharing="site",
        vectors=[vector(i) for i in range(5)],
        personal=True,
        biometric=True,
    )


def test_enroll_and_inspect_do_not_issue_attendance_capabilities(trial, app, monkeypatch):
    def forbidden(*args, **kwargs):
        pytest.fail("No attendance function can be called by MoveFace")

    monkeypatch.setattr(face_trial, "ticket", forbidden)
    monkeypatch.setattr(face_trial, "record_visit", forbidden)
    monkeypatch.setattr(terminal_members, "record_visit", forbidden)
    t = make_service(trial)
    web = Browser(t).active()
    unit = connect(t, app)
    assert unit.post("moveface-ready", HELLO)["action"] == "pending"
    scope = permit(t, unit)
    data = registration(t, unit, web, scope)
    read = dict(trial=scope, profile=face_trial.PROFILE, grant=data["grant"])
    assert unit.post("moveface-read", read)["templates"] == []
    for missing in ("biometric", "personal"):
        unit.post("trial-enroll", {**data, missing: False}, 403)
    unit.post("trial-enroll", {**data, "sharing": "organization"}, 409)
    unit.post("trial-enroll", {**data, "member": secrets.token_hex(32)}, 403)
    unit.post("trial-enroll", {**data, "profile": "unknown"}, 422)
    assert unit.post("trial-enroll", data)["action"] == "registered"
    unit.post("trial-enroll", data, 403)
    unit.post("moveface-read", read, 403)
    assert unit.post("trial-enroll", registration(t, unit, web, scope))["action"] == "exists"
    read["grant"] = unlock(t, unit)
    nonce = str(uuid4())
    response = unit.post("moveface-read", read, nonce=nonce)
    unit.post("moveface-read", read, 409, nonce=nonce)
    assert response["templates"] == [data["vectors"]]
    assert response["issued_at"] < response["expires"] <= response["issued_at"] + 45
    assert set(response) == {
        "org_id",
        "device_id",
        "operation",
        "issued_at",
        "nonce",
        "action",
        "purpose",
        "trial",
        "profile",
        "templates",
        "expires",
    }
    assert data["ref"] not in str(response)
    for op, body in (
        ("trial-gallery", dict(trial=scope, profile=face_trial.PROFILE)),
        (
            "trial-attend",
            dict(trial=scope, ref=data["ref"], checked=epoch(), ticket=secrets.token_hex(32)),
        ),
        ("member-login", web.auth),
        ("member-login", {**web.auth, "intent": "trial-face"}),
        ("operator-panel", dict(grant=read["grant"], action="inspect")),
        ("sync", SYNC),
        ("local-sync", {}),
        ("decide", {}),
        ("member-qr", {}),
        ("apply", {}),
    ):
        unit.post(op, body, 403)
    # Withdrawal takes effect on the next read. The app must re-read before success.
    t.admin("DELETE", f"/people/{web.person}/sites/{t.site}/face", status=204)
    assert unit.post("moveface-read", read)["templates"] == []
    unit.post("moveface-end", {"grant": read["grant"]})
    unit.post("moveface-read", read, 403)
    assert t.admin("GET", "/visits")["total"] == 0


def test_scoped_read_checks_site_key_member_and_version(trial, app):
    t = make_service(trial)
    web = Browser(t).active()
    one = connect(t, app)
    scope = permit(t, one)
    wrong_scope = str(uuid4())
    grant = unlock(t, one)
    query = dict(trial=scope, grant=grant, profile=face_trial.PROFILE)
    one.post("moveface-read", {**query, "trial": wrong_scope}, 403)
    one.post("moveface-read", {**query, "site_id": t.site}, 422)
    one.post("moveface-read", {**query, "org_id": str(uuid4())}, 422)
    one.post(
        "moveface-member", dict(trial=scope, grant=grant, **web.auth, intent="attendance"), 422
    )
    assert (
        one.post(
            "moveface-member",
            dict(
                trial=scope,
                grant=grant,
                login=web.auth["login"],
                password=secrets.token_urlsafe(30),
            ),
        )["action"]
        == "invalid"
    )
    previous = registration(t, one, web, scope)
    fresh = unlock(t, one)
    one.post("trial-enroll", {**previous, "grant": fresh}, 403)
    one.post("moveface-end", dict(grant=previous["grant"]))
    one.post("moveface-read", {**query, "grant": fresh})
    assert one.post("moveface-ready", {"app_version": "moveface-1.0-11"})["action"] == "pending"
    one.post("moveface-read", {**query, "grant": fresh}, 403)
    one.post("moveface-ready", HELLO)
    one.post("moveface-read", {**query, "grant": fresh}, 403)
    set_sharing(t, True)
    record = registration(t, one, web, scope)
    one.post("trial-enroll", {**record, "sharing": "organization"})
    t.device.post("moveface-ready", HELLO, 403)
    first = enable(t, t.device)
    t.device.post("sync", {**SYNC, "app_version": BUILD})
    assert t.device.post("trial-gallery", dict(trial=first, profile=face_trial.PROFILE))[
        "vectors"
    ] == {record["ref"]: record["vectors"]}
    site = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    second = connect(t, app, site=site, login="annex")
    scope2 = permit(t, second, site=site)
    query2 = dict(trial=scope2, grant=unlock(t, second), profile=face_trial.PROFILE)
    second.post("moveface-read", query, 403)
    assert second.post("moveface-read", query2)["templates"] == []
    t.admin("PUT", f"/people/{web.person}/sites/{site}", t.permission, 204)
    assert second.post("moveface-read", query2)["templates"] == [record["vectors"]]
    set_sharing(t, False)
    assert second.post("moveface-read", query2)["templates"] == []
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.ios_face_trials SET key_hash=%s WHERE id=%s",
            (secrets.token_bytes(32), scope2),
        )
    second.post("moveface-read", query2, 403)
    assert t.admin("GET", "/visits")["total"] == 0


def test_restricted_role_survives_reconnect_and_replacement(trial, app):
    t = make_service(trial)
    identity, credentials = issue(t, new(t, "face", "ios"))
    invite = sign_in(app, {**credentials, **APP})
    sign_in(app, credentials, 403)
    unit, proof = device(app, t, invite, "ios")
    unit.post("pair", proof, 401)
    unit.post("pair", {**proof, **APP})
    scope = permit(t, unit)
    key = unlock(t, unit)
    path = f"/devices/{identity}"
    t.admin("POST", path + "/command", {"command": "block"})
    assert unit.post("moveface-ready", HELLO)["action"] == "blocked"
    unit.post("moveface-read", dict(trial=scope, grant=key, profile=face_trial.PROFILE), 403)
    t.admin("POST", path + "/command", {"command": "resume"})
    unit.post("sync", SYNC, 403)
    change = {"login": "face", "password": secrets.token_urlsafe(24)}
    t.admin("PUT", path + "/account", change)
    unit.post("sync", SYNC, 403)
    change["password"] = secrets.token_urlsafe(24)
    t.admin("POST", path + "/replace", {**change, "platform": "android"}, 422)
    t.admin("POST", path + "/replace", {**change, "platform": "ios"}, 201)
    assert unit.post("moveface-ready", HELLO)["action"] == "wipe"
    unit.post("moveface-read", dict(trial=scope, grant=key, profile=face_trial.PROFILE), 403)
    credentials["password"] = change["password"]
    sign_in(app, credentials, 403)
    fresh, secret = device(app, t, sign_in(app, {**credentials, **APP}), "ios")
    fresh.post("pair", {**secret, **APP})
    assert fresh.post("moveface-ready", HELLO)["action"] == "pending"
    fresh.post("sync", SYNC, 403)
    _, android = issue(t, new(t, "tablet", "android"))
    sign_in(app, {**android, **APP}, 412)
    assert t.admin("GET", "/visits")["total"] == 0


def test_read_never_crosses_org_and_rechecks_authorization(trial, app):
    t = make_service(trial)
    web = Browser(t).active()
    set_sharing(t, True)
    first = connect(t, app)
    scope = permit(t, first)
    data = registration(t, first, web, scope)
    first.post("trial-enroll", {**data, "sharing": "organization"})
    first_query = dict(trial=scope, profile=face_trial.PROFILE, grant=unlock(t, first))
    assert first.post("moveface-read", first_query)["templates"] == [data["vectors"]]
    other = make_service(trial)
    set_sharing(other, True)
    second = connect(other, app)
    second_scope = permit(other, second)
    query = dict(trial=second_scope, profile=face_trial.PROFILE, grant=unlock(other, second))
    assert second.post("moveface-read", query)["templates"] == []
    second.post("moveface-read", {**query, "trial": scope}, 403)
    second.post("moveface-read", {**query, "grant": first_query["grant"]}, 403)
    second.post("trial-enroll", data, 403)
    other.admin("DELETE", f"/devices/{second.id}/operator-key", status=204)
    second.post("moveface-read", query, 403)
    assert other.admin("GET", "/visits")["total"] == 0
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.organizations SET features=ARRAY['kiosk','people','member','kiosk_login'] WHERE id=%s",
            (t.org,),
        )
    first.post("moveface-read", first_query, 403)
    assert first.post("moveface-ready", HELLO)["action"] == "blocked"
