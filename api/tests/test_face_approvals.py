"""Platform authorization through to the signed app, with synthetic identities only."""

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import psycopg
import pytest

from facepass import face_trial
from facepass.security import epoch
from tests.support import SYNC
from tests.test_face_trial import BUILD, enable
from tests.test_kiosk_accounts import app as app
from tests.test_kiosk_accounts import issue, new
from tests.test_moveface import HELLO, VERSION, connect, registration, unlock
from tests.test_platform_console import BASE, staff
from tests.test_visits import make_service
from tests.test_web_members import Browser

pytestmark = pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 DB 필요")
PATH = BASE + "/face-approvals"
KST = ZoneInfo("Asia/Seoul")


def listing(t, **filters):
    response = t.http.get(PATH, params={"org_id": t.org, **filters})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert not any(s in response.text for s in ("password", "public_key", "key_hash", "scope_id"))
    return response.json()


def url(t, unit):
    return f"{PATH}/{t.org}/{unit.id}"


def change(t, unit, csrf, *, until=None, expect=200):
    row = next(r for r in listing(t)["items"] if r["device_id"] == unit.id)
    data = dict(site_id=row["site_id"], revision=row["revision"], action="stop")
    if until:
        data.update(action="approve", valid_through=until)
    response = t.http.put(url(t, unit), headers=csrf, json=data)
    assert response.status_code == expect, response.text
    return response.json().get("action")


def test_approval_lifecycle_keeps_consented_expiry_and_rejects_stale_consent(trial, app):
    t = make_service(trial)
    member = Browser(t).active()
    unit = connect(t, app)
    assert unit.post("moveface-ready", HELLO)["action"] == "pending"
    csrf = staff(t)
    page = listing(t, status="pending", q=t.slug + ".face")
    assert page["total"] == 1 and page["items"][0]["app_version"] == VERSION
    assert not page["items"][0]["can_stop"]
    today = date.fromisoformat(page["today"])
    end = today + timedelta(days=186)
    assert change(t, unit, csrf, until=end.isoformat()) == "face.approved"
    ready = unit.post("moveface-ready", HELLO)
    assert ready["action"] == "ready" and ready["expires"] == int(
        datetime.combine(end + timedelta(days=1), time.min, KST).timestamp()
    )
    original = registration(t, unit, member, ready["trial"])
    assert unit.post("trial-enroll", original)["action"] == "registered"
    old = registration(t, unit, member, ready["trial"])
    assert change(t, unit, csrf, until=page["latest"]) == "face.extended"
    unit.post("trial-enroll", old, 403)
    extended = unit.post("moveface-ready", HELLO)
    assert extended["expires"] > epoch() + 3650 * 86400
    assert extended["trial"] != ready["trial"]
    read = dict(trial=extended["trial"], grant=old["grant"], profile=face_trial.PROFILE)
    unit.post("moveface-read", read, 403)
    read["grant"] = unlock(t, unit)
    assert unit.post("moveface-read", read)["templates"] == [original["vectors"]]
    assert change(t, unit, csrf) == "face.stopped"
    assert unit.post("moveface-ready", HELLO)["action"] == "pending"
    unit.post("moveface-read", read, 403)
    assert listing(t, status="stopped")["total"] == 1
    change(t, unit, csrf, expect=409)
    assert change(t, unit, csrf, until=page["latest"]) == "face.reapproved"
    unit.post("moveface-read", read, 403)
    assert change(t, unit, csrf, until=page["today"]) == "face.shortened"
    restored = unit.post("moveface-ready", HELLO)
    assert restored["trial"] != extended["trial"]
    assert listing(t, status="active")["items"][0]["expires"] == restored["expires"]
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        stored = db.execute(
            "SELECT expires FROM fp.trial_face_templates WHERE device_id=%s", (unit.id,)
        ).fetchone()
        assert stored[0] == ready["expires"]
    assert t.admin("GET", "/visits")["total"] == 0
    logs = t.http.get(BASE + "/changes", params={"org_id": t.org}).json()["items"]
    assert [row["action"] for row in logs[:5]] == [
        "face.shortened",
        "face.reapproved",
        "face.stopped",
        "face.extended",
        "face.approved",
    ]
    assert logs[0]["snapshot"]["previous_expires"] == extended["expires"]
    assert logs[0]["snapshot"]["expires"] == restored["expires"]
    assert logs[0]["snapshot"]["device_id"] == unit.id


def test_requires_operator_origin_current_device_and_valid_calendar_day(trial, app):
    t = make_service(trial)
    unit = connect(t, app)
    unit.post("moveface-ready", HELLO)
    assert t.http.get(PATH).status_code == 401
    csrf = staff(t)
    page = listing(t)
    assert page["total"] == 1  # a regular paired iPhone is never eligible for first approval
    target = url(t, unit)
    data = dict(
        action="approve",
        site_id=t.site,
        revision=page["items"][0]["revision"],
        valid_through=page["latest"],
    )
    assert t.http.put(target, json=data).status_code == 403
    bad = {**csrf, "origin": "https://wrong.example"}
    assert t.http.put(target, headers=bad, json=data).status_code == 403
    assert t.http.put(url(trial, unit), headers=csrf, json=data).status_code == 404
    assert t.http.put(url(t, t.device), headers=csrf, json=data).status_code == 404
    assert t.http.put(target, headers=csrf, json={**data, "site_id": trial.site}).status_code == 404
    for day in [
        None,
        0,
        "",
        "2030-02-30",
        "2030-05-01T05:00:00Z",
        (date.fromisoformat(page["today"]) - timedelta(days=1)).isoformat(),
        (date.fromisoformat(page["latest"]) + timedelta(days=1)).isoformat(),
    ]:
        assert (
            t.http.put(target, headers=csrf, json={**data, "valid_through": day}).status_code == 422
        )
    for extra in [{"action": "stop"}, {"version": "other"}, {"key_hash": "other"}]:
        assert t.http.put(target, headers=csrf, json={**data, **extra}).status_code == 422
    assert listing(t, q="%")["total"] == 0
    assert unit.post("moveface-ready", HELLO)["action"] == "pending"
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: t.http.put(target, headers=csrf, json=data), range(2)))
    assert sorted(r.status_code for r in responses) == [200, 409]
    change(t, unit, csrf, until=page["latest"], expect=409)
    assert unit.post("moveface-ready", HELLO)["action"] == "ready"


def test_pair_first_then_check_build_key_contract_and_expiry_every_time(trial, app):
    t = make_service(trial)
    csrf = staff(t)
    identity, _ = issue(t, new(t, "desk", "ios"))
    page = listing(t)
    pending = page["items"][0]
    assert pending["device_id"] == identity and pending["reason"] == "connect"
    body = dict(action="approve", valid_through=page["latest"], site_id=t.site)
    path = f"{PATH}/{t.org}/{identity}"
    assert (
        t.http.put(path, headers=csrf, json={**body, "revision": pending["revision"]}).status_code
        == 409
    )
    unit = connect(t, app)
    assert listing(t, q=t.slug + ".face")["items"][0]["reason"] == "connect"
    unit.post("moveface-ready", HELLO)
    old = listing(t, status="pending")["items"][0]
    update = {"app_version": "moveface-1.0-12"}
    assert unit.post("moveface-ready", update)["action"] == "pending"
    response = t.http.put(url(t, unit), headers=csrf, json={**body, "revision": old["revision"]})
    assert response.status_code == 409
    change(t, unit, csrf, until=page["latest"])
    assert unit.post("moveface-ready", update)["action"] == "ready"
    assert unit.post("moveface-ready", HELLO)["action"] == "pending"
    assert listing(t, status="changed")["total"] == 1
    assert change(t, unit, csrf, until=page["latest"]) == "face.reapproved"
    assert unit.post("moveface-ready", HELLO)["action"] == "ready"
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.ios_face_trials SET key_hash=%s WHERE device_id=%s",
            (os.urandom(32), unit.id),
        )
    assert unit.post("moveface-ready", HELLO)["action"] == "pending"
    assert listing(t, status="changed")["total"] == 1
    change(t, unit, csrf, until=page["latest"])
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.ios_face_trials SET starts=%s,expires=%s WHERE device_id=%s",
            (epoch() - 60, epoch(), unit.id),
        )
    assert listing(t, status="expired")["total"] == 1
    assert unit.post("moveface-ready", HELLO)["action"] == "pending"
    change(t, unit, csrf, until=page["today"])
    assert unit.post("moveface-ready", HELLO)["action"] == "ready"
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.organizations SET features=array_remove(features,'face') WHERE id=%s",
            (t.org,),
        )
    assert unit.post("moveface-ready", HELLO)["action"] == "blocked"
    disabled = listing(t, q=t.slug + ".face")["items"][0]
    assert disabled["reason"] == "features" and disabled["can_stop"]
    change(t, unit, csrf, until=page["latest"], expect=409)
    assert change(t, unit, csrf) == "face.stopped"


def test_existing_pilot_renewal_never_opens_other_kiosks_or_db_roles(trial):
    t = make_service(trial)
    unit = t.device
    csrf = staff(t)
    assert not listing(t)["total"]
    previous = enable(t, unit)
    hello = {**SYNC, "app_version": BUILD}
    assert unit.post("sync", hello)["services"]["face_trial"]["id"] == previous
    row = listing(t)["items"][0]
    assert not row["moveface"] and not row["login"]
    assert change(t, unit, csrf, until=listing(t)["latest"]) == "face.extended"
    assert unit.post("sync", hello)["services"]["face_trial"]["id"] != previous
    change(t, unit, csrf)
    assert "face_trial" not in unit.post("sync", hello)["services"]
    with psycopg.connect(os.environ["FP_CONTROL_URL"]) as db:
        for table in [
            "fp.device_credentials",
            "fp.kiosk_accounts",
            "fp.ios_face_trials",
            "fp.trial_face_templates",
        ]:
            assert not db.execute(
                "SELECT has_table_privilege(current_user,%s,'SELECT,UPDATE,INSERT,DELETE')",
                (table,),
            ).fetchone()[0]
    with psycopg.connect(os.environ["FP_DATABASE_URL"]) as db:
        assert not db.execute(
            """SELECT has_function_privilege(current_user,oid,'EXECUTE')
            FROM pg_proc WHERE proname='change_face_device'"""
        ).fetchone()[0]
        assert not db.execute(
            "SELECT has_schema_privilege(current_user,'control','USAGE')"
        ).fetchone()[0]
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(
                "UPDATE fp.ios_face_trials SET expires=starts+3655*86400 WHERE device_id=%s",
                (unit.id,),
            )
