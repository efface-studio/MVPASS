"""Platform authorization through to the signed app, with synthetic identities only."""

import os
import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta
from threading import Barrier
from zoneinfo import ZoneInfo

import psycopg
import pytest

from facepass import face_trial
from facepass.db import bind
from facepass.security import canonical, epoch
from tests.support import SYNC
from tests.test_face_trial import BUILD, approval, credentials, enable, set_sharing
from tests.test_kiosk_accounts import app as app
from tests.test_kiosk_accounts import device, issue, new, sign_in
from tests.test_moveface import HELLO, VERSION, connect, registration, unlock
from tests.test_platform_console import BASE, staff
from tests.test_sheets import opened
from tests.test_visits import make_service
from tests.test_web_members import Browser, codes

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


def change(t, unit, csrf, *, until=None, expect=200, camera=None):
    row = next(r for r in listing(t)["items"] if r["device_id"] == unit.id)
    data = dict(site_id=row["site_id"], revision=row["revision"], action="stop")
    if until:
        data.update(action="approve", valid_through=until)
        if camera:
            data["camera"] = camera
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
    pending = t.http.get(BASE + "/menu-counts").json()["approvals"]
    assert pending > 0
    assert not page["items"][0]["can_stop"]
    today = date.fromisoformat(page["today"])
    end = today + timedelta(days=186)
    assert change(t, unit, csrf, until=end.isoformat()) == "face.approved"
    assert t.http.get(BASE + "/menu-counts").json()["approvals"] == pending - 1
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
    assert page["total"] == 1  # a legacy iPhone without a kiosk account is not a new applicant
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


def connect_kiosk(t, gateway, login="lobby", platform="ios", site=None):
    data = new(t, login, platform)
    if site:
        data["site_id"] = site
    _, account = issue(t, data)
    unit, proof = device(gateway, t, sign_in(gateway, account), platform)
    assert unit.post("pair", proof)["action"] == "paired"
    return unit


PHONE = {**SYNC, "app_version": "0.5.8", "health": "standby"}
RGB = "rgb_challenge_v1"
ANDROID = {**SYNC, "app_version": "0.6.5", "health": "standby", "face_camera": RGB}


@pytest.mark.parametrize(
    ("platform", "sync"),
    [
        ("ios", PHONE),
        ("ipados", {**PHONE, "ipad_depth": True}),
        ("ios", {**PHONE, "face_camera": "depth"}),
        ("ipados", {**PHONE, "face_camera": "depth"}),
        ("ios", {**PHONE, "face_camera": "rgb_challenge_v1"}),
        ("ipados", {**PHONE, "face_camera": "rgb_challenge_v1"}),
        ("android", ANDROID),
    ],
)
def test_movepass_login_approval_sync_enroll_attend_and_stop(trial, app, platform, sync):
    t = make_service(trial)
    web = Browser(t).active()
    unit = connect_kiosk(t, app, platform=platform)
    t.device = unit
    csrf = staff(t)
    login = t.slug + ".lobby"
    if platform == "android":
        assert not listing(t, q=login)["total"]
    else:
        assert listing(t, q=login)["items"][0]["reason"] == "connect"
    assert "face_trial" not in unit.post("sync", sync)["services"]
    row = listing(t, q=login, status="pending")["items"][0]
    assert row["device_id"] == unit.id and not row["moveface"] and not row["reason"]

    def status():
        detail = next(x for x in t.admin("GET", "/devices") if x["id"] == unit.id)
        return detail["face_approval"]

    camera = sync.get("face_camera")
    assert row["camera"] == camera
    assert status() == dict(
        status="pending",
        moveface=False,
        expires=None,
        reason=None,
        **({"camera": camera} if camera else {}),
    )
    assert change(t, unit, csrf, until=listing(t)["latest"], camera=camera) == "face.approved"
    services = unit.post("sync", sync)["services"]
    assert services["face_status"] == "trial" and not services["face"]
    assert status()["status"] == "active"
    assert status()["expires"] == services["face_trial"]["expires"]
    scope = services["face_trial"]["id"]
    if camera:
        assert services["face_trial"]["camera"] == camera
    else:
        assert "camera" not in services["face_trial"]
    unit.post("moveface-ready", HELLO, 403)
    consent = approval(t, web, scope)
    unit.post("trial-enroll", {**consent, "biometric": False}, 403)
    assert unit.post("trial-enroll", consent)["action"] == "registered"
    refs = dict(trial=scope, profile=face_trial.PROFILE)
    roster = unit.post("trial-gallery", refs)
    ref = consent["ref"]
    match = dict(trial=scope, ref=ref, checked=roster["checked"], ticket=roster["tickets"][ref])
    assert unit.post("trial-attend", match)["action"] == "attended"
    assert t.admin("GET", "/visits")["total"] == 1
    assert change(t, unit, csrf) == "face.stopped"
    assert status()["status"] == "stopped"
    assert "face_trial" not in unit.post("sync", sync)["services"]
    unit.post("trial-attend", match, 403)
    assert change(t, unit, csrf, until=listing(t)["today"], camera=camera) == "face.reapproved"
    assert unit.post("sync", sync)["services"]["face_trial"]["id"] != scope
    unit.post("trial-attend", match, 403)


@pytest.mark.parametrize(
    ("first", "second", "concurrent"),
    [
        (("ipados", "depth"), ("ipados", RGB), False),
        (("ipados", RGB), ("ipados", "depth"), True),
        (("ipados", RGB), ("ipados", RGB), True),
        (("ios", "depth"), ("android", RGB), True),
        (("android", RGB), ("ipados", RGB), True),
        (("android", RGB), ("android", RGB), False),
    ],
)
def test_two_approved_kiosks_share_registration_and_one_daily_visit(
    trial, app, monkeypatch, first, second, concurrent
):
    t = make_service(trial)
    member = Browser(t).active()
    units = [connect_kiosk(t, app, "east", first[0]), connect_kiosk(t, app, "west", second[0])]
    t.device = units[0]
    csrf = staff(t)
    requests = []
    for unit, (platform, camera) in zip(units, (first, second), strict=True):
        sync = ANDROID if platform == "android" else {**PHONE, "face_camera": camera}
        assert "face_trial" not in unit.post("sync", sync)["services"]
        change(t, unit, csrf, until=listing(t)["latest"], camera=camera)
        permit = unit.post("sync", sync)["services"]["face_trial"]
        assert permit["camera"] == camera
        requests.append(dict(trial=permit["id"], profile=face_trial.PROFILE))

    assert requests[0]["trial"] != requests[1]["trial"]
    assert not units[1].post("trial-gallery", requests[1])["vectors"]
    consent = approval(t, member, requests[0]["trial"])
    assert units[0].post("trial-enroll", consent)["action"] == "registered"
    ref = consent["ref"]
    t.device = units[1]
    duplicate = approval(t, member, requests[1]["trial"])
    assert units[1].post("trial-enroll", duplicate)["action"] == "exists"
    t.device = units[0]
    reports = []
    for unit, request in zip(units, requests, strict=True):
        roster = unit.post("trial-gallery", request)
        assert roster["vectors"] == {ref: consent["vectors"]}
        reports.append(
            dict(
                trial=request["trial"],
                ref=ref,
                checked=roster["checked"],
                ticket=roster["tickets"][ref],
            )
        )
    # Each kiosk must obtain its own authorization for the shared reference.
    units[1].post("trial-attend", {**reports[0], "trial": requests[1]["trial"]}, 403)
    barrier = Barrier(2, timeout=10)

    def attend(index):
        if concurrent:
            barrier.wait()
        return units[index].post("trial-attend", reports[index])["action"]

    if concurrent:
        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(attend, (0, 1)))
        assert sorted(replies) == ["already_attended", "attended"]
    else:
        replies = [attend(0), attend(1)]
        assert replies == ["attended", "already_attended"]
    assert units[1].post("member-login", member.auth)["action"] == "already_attended"
    raw = codes(monkeypatch)
    member.send("POST", "qr")
    assert units[0].post("member-qr", {"code": raw[0]})["action"] == "already_attended"
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        rows = db.execute(
            """SELECT device_id::text, method FROM fp.visits
               WHERE org_id=%s AND site_id=%s AND user_id=%s AND NOT voided""",
            (t.org, t.site, member.person),
        ).fetchall()
        assert rows == [(units[replies.index("attended")].id, "local_face")]
    assert t.admin("GET", "/dashboard?site_id=" + t.site)["attendance"] == 1
    units[0].post("trial-withdraw", credentials(t, member, requests[0]["trial"]))
    assert not units[1].post("trial-gallery", requests[1])["vectors"]
    assert units[1].post("trial-attend", reports[1])["action"] == "disabled"


def test_ipad_capability_cannot_grant_approval_and_old_client_cannot_inherit_it(trial, app):
    t = make_service(trial)
    unit = connect_kiosk(t, app, platform="ipados")
    csrf = staff(t)
    until = listing(t)["latest"]
    supported = {**PHONE, "ipad_depth": True}
    unavailable = {**PHONE, "ipad_depth": False}
    unit.post("sync", {**PHONE, "ipad_depth": "yes"}, 422)
    for sync, reason in ((PHONE, "ipad_update"), (unavailable, "ipad_camera")):
        assert "face_trial" not in unit.post("sync", sync)["services"]
        row = listing(t, status="unavailable")["items"][0]
        assert row["reason"] == reason and row["device_id"] == unit.id
        change(t, unit, csrf, until=until, expect=409)
    assert "face_trial" not in unit.post("sync", supported)["services"]
    pending = listing(t, status="pending")["items"][0]
    unit.post("sync", unavailable)
    stale = dict(
        action="approve", site_id=t.site, revision=pending["revision"], valid_through=until
    )
    assert t.http.put(url(t, unit), headers=csrf, json=stale).status_code == 409
    unit.post("sync", supported)
    assert change(t, unit, csrf, until=until) == "face.approved"
    permit = unit.post("sync", supported)["services"]["face_trial"]
    for sync in (PHONE, unavailable):
        assert "face_trial" not in unit.post("sync", sync)["services"]
        unit.post("trial-gallery", dict(trial=permit["id"], profile=face_trial.PROFILE), 403)
        assert listing(t)["items"][0]["can_stop"]
    assert change(t, unit, csrf) == "face.stopped"
    assert "face_trial" not in unit.post("sync", supported)["services"]


def test_movepass_approval_requires_supported_account_and_scoped_status(trial, app):
    t = make_service(trial)
    unit = connect_kiosk(t, app)
    other_site = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    second = connect_kiosk(t, app, "annex", site=other_site)
    tablet = connect_kiosk(t, app, "tablet", platform="ipados")
    csrf = staff(t)
    for terminal in (unit, second, tablet):
        terminal.post("sync", PHONE)
    page = listing(t)
    assert {item["device_id"] for item in page["items"]} == {unit.id, second.id, tablet.id}
    assert listing(t, q="아이패드")["items"][0]["reason"] == "ipad_update"
    assert listing(t, q="ipad")["items"][0]["platform"] == "ipados"
    pending = listing(t, q=t.slug + ".lobby")["items"][0]
    for version in ("0.6.4", HELLO["app_version"]):
        unit.post("sync", {**PHONE, "app_version": version})
        assert listing(t, q=t.slug + ".lobby")["items"][0]["reason"] == "unsupported"
        change(t, unit, csrf, until=page["latest"], expect=409)
    stale = dict(
        action="approve", site_id=t.site, revision=pending["revision"], valid_through=page["today"]
    )
    assert t.http.put(url(t, unit), headers=csrf, json=stale).status_code == 409
    assert "face_trial" not in unit.post("sync", PHONE)["services"]
    with psycopg.connect(os.environ["FP_DATABASE_URL"]) as db:
        query = "SELECT device_id::text FROM fp.kiosk_face_status WHERE org_id=%s"
        bind(db, trial.org)
        assert not db.execute(query, (t.org,)).fetchall()
        bind(db, t.org, t.site)
        assert set(db.execute(query, (t.org,)).fetchall()) == {(unit.id,), (tablet.id,)}
        bind(db, t.org, other_site)
        assert db.execute(query, (t.org,)).fetchall() == [(second.id,)]
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute("UPDATE fp.kiosk_accounts SET password_hash=NULL WHERE device_id=%s", (unit.id,))
    assert not listing(t, q=t.slug + ".lobby")["total"]
    assert t.http.put(url(t, unit), headers=csrf, json=stale).status_code == 404


@pytest.mark.parametrize("platform", ["ios", "ipados"])
def test_camera_changes_never_reuse_a_permit_or_an_open_approval(trial, app, platform):
    t = make_service(trial)
    unit = connect_kiosk(t, app, platform=platform)
    csrf = staff(t)
    legacy = PHONE if platform == "ios" else {**PHONE, "ipad_depth": True}
    depth = {**PHONE, "face_camera": "depth"}
    rgb = {**PHONE, "face_camera": "rgb_challenge_v1"}
    unavailable = {**PHONE, "face_camera": "unavailable", "ipad_depth": True}
    unit.post("sync", {**PHONE, "face_camera": "rgb"}, 422)
    unit.post("sync", {**PHONE, "face_camera": True}, 422)
    unit.post("sync", legacy)
    until = listing(t)["latest"]
    change(t, unit, csrf, until=until, camera=rgb["face_camera"], expect=409)
    assert change(t, unit, csrf, until=until) == "face.approved"
    original = unit.post("sync", legacy)["services"]["face_trial"]
    assert unit.post("sync", depth)["services"]["face_trial"] == {**original, "camera": "depth"}
    assert listing(t, q="TrueDepth")["total"] == 1

    assert "face_trial" not in unit.post("sync", rgb)["services"]
    unit.post("trial-gallery", dict(trial=original["id"], profile=face_trial.PROFILE), 403)
    pending = listing(t, q="동작 확인", status="changed")["items"][0]
    assert pending["approved_camera"] == "depth" and pending["camera"] == rgb["face_camera"]
    change(t, unit, csrf, until=until, expect=409)
    change(t, unit, csrf, until=until, camera="depth", expect=409)
    change(t, unit, csrf, until=until, camera="unavailable", expect=422)
    assert "face_trial" not in unit.post("sync", depth)["services"]
    assert "face_trial" not in unit.post("sync", rgb)["services"]
    stale = dict(
        action="approve",
        site_id=t.site,
        revision=pending["revision"],
        valid_through=until,
        camera=rgb["face_camera"],
    )
    assert t.http.put(url(t, unit), headers=csrf, json=stale).status_code == 409
    assert change(t, unit, csrf, until=until, camera=rgb["face_camera"]) == "face.reapproved"
    granted = unit.post("sync", rgb)["services"]["face_trial"]
    assert granted["id"] != original["id"] and granted["camera"] == rgb["face_camera"]
    logs = t.http.get(BASE + "/changes", params={"org_id": t.org}).json()["items"]
    assert logs[0]["snapshot"]["camera"] == rgb["face_camera"]
    # A missing report cannot fall back to the old implicit iPhone capability.
    for report in (legacy, unavailable, {**PHONE, "face_camera": None}):
        assert "face_trial" not in unit.post("sync", report)["services"]
        row = listing(t, status="unavailable")["items"][0]
        assert row["reason"] == "camera" and row["can_stop"]
        change(t, unit, csrf, until=until, camera=rgb["face_camera"], expect=409)
    assert "face_trial" not in unit.post("sync", rgb)["services"]
    unit.post("trial-gallery", dict(trial=granted["id"], profile=face_trial.PROFILE), 403)
    assert change(t, unit, csrf) == "face.stopped"
    assert "face_trial" not in unit.post("sync", rgb)["services"]


@pytest.mark.parametrize(
    ("platform", "rgb", "reason"),
    [("ios", {**PHONE, "face_camera": RGB}, "unsupported"), ("android", ANDROID, "android_update")],
)
def test_rgb_requires_current_version_key_account_and_unexpired_permission(
    trial, app, platform, rgb, reason
):
    t = make_service(trial)
    unit = connect_kiosk(t, app, platform=platform)
    csrf = staff(t)
    camera = rgb["face_camera"]
    until = listing(t)["latest"]
    unit.post("sync", rgb)
    assert change(t, unit, csrf, camera=camera, until=until) == "face.approved"
    assert "face_trial" not in unit.post("sync", {**rgb, "app_version": "0.5.9"})["services"]
    assert listing(t)["items"][0]["reason"] == reason
    change(t, unit, csrf, camera=camera, until=until, expect=409)
    assert "face_trial" not in unit.post("sync", rgb)["services"]
    assert change(t, unit, csrf, camera=camera, until=until) == "face.reapproved"
    for sql, arguments, status in [
        (
            "UPDATE fp.ios_face_trials SET key_hash=%s WHERE device_id=%s",
            (os.urandom(32), unit.id),
            "changed",
        ),
        (
            "UPDATE fp.ios_face_trials SET starts=%s,expires=%s WHERE device_id=%s",
            (epoch() - 60, epoch(), unit.id),
            "expired",
        ),
        (
            "UPDATE fp.kiosk_accounts SET password_hash=NULL WHERE device_id=%s",
            (unit.id,),
            "unavailable",
        ),
    ]:
        scope = unit.post("sync", rgb)["services"]["face_trial"]["id"]
        with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
            db.execute(sql, arguments)
        unit.post("trial-gallery", dict(trial=scope, profile=face_trial.PROFILE), 403)
        assert "face_trial" not in unit.post("sync", rgb)["services"]
        assert listing(t)["items"][0]["status"] == status
        if status != "unavailable":
            assert change(t, unit, csrf, camera=camera, until=until) == "face.reapproved"
    change(t, unit, csrf, camera=camera, until=until, expect=409)
    assert change(t, unit, csrf) == "face.stopped"


def test_rgb_reports_are_signed_and_limited_to_attendance_kiosks(trial, app):
    t = make_service(trial)
    unit = connect_kiosk(t, app)
    moveface = connect(t, app)
    csrf = staff(t)
    rgb = {**PHONE, "face_camera": "rgb_challenge_v1"}
    # A valid signature over a different report does not apply the camera change.
    path, headers, _ = unit.request("sync", {**PHONE, "face_camera": "depth"})
    assert unit.http.post(path, headers=headers, content=canonical(rgb)).status_code == 401
    assert listing(t, device_id=unit.id)["items"][0]["camera"] is None
    moveface.post("sync", rgb, 403)
    assert moveface.post("moveface-ready", HELLO)["action"] == "pending"
    assert listing(t, device_id=moveface.id)["items"][0]["camera"] is None
    change(t, moveface, csrf, until=listing(t)["today"], camera=rgb["face_camera"], expect=409)
    for platform, purpose in [
        ("ios", "access"),
        ("ipados", "reservation"),
        ("android", "attendance"),
    ]:
        other, _ = t.pair(t.site, platform, purpose)
        assert "face_trial" not in other.post("sync", rgb)["services"]
        assert listing(t, device_id=other.id)["total"] == 0
    assert "face_trial" not in unit.post("sync", rgb)["services"]
    page = listing(t, q="RGB")
    assert page["total"] == 1
    row = page["items"][0]
    assert row["device_id"] == unit.id
    labels, count = opened(t.http.get(PATH, params={"org_id": t.org, "q": "RGB", "excel": True}))
    assert count == 1 and "일반 카메라 · 동작 확인 시험" in labels
    assert row["revision"] not in labels and unit.id not in labels

    # Also cover an older API process still using the original six-argument SQL call.
    with psycopg.connect(os.environ["FP_CONTROL_URL"]) as db:
        operation = db.execute(
            """SELECT control.change_face_device(id,%s,%s,%s,%s,%s) FROM control.operators
               WHERE enabled LIMIT 1""",
            (t.org, t.site, unit.id, row["revision"], page["today"]),
        ).fetchone()
        assert operation == ("camera",)
    assert "face_trial" not in unit.post("sync", rgb)["services"]


def test_android_rgb_requires_the_exact_report_and_a_fresh_approval(trial, app):
    t = make_service(trial)
    unit = connect_kiosk(t, app, platform="android")
    csrf = staff(t)
    for sync in (SYNC, {**PHONE, "face_camera": RGB}, {**ANDROID, "app_version": "0.6.4"}):
        assert "face_trial" not in unit.post("sync", sync)["services"]
        assert not listing(t)["total"]
    assert "face_trial" not in unit.post("sync", ANDROID)["services"]
    page = listing(t, q="안드로이드", status="pending")
    assert page["total"] == 1 and page["items"][0]["platform"] == "android"
    assert not listing(t, q="아이폰")["total"]
    labels, count = opened(
        t.http.get(PATH, params={"org_id": t.org, "q": "Android", "excel": True})
    )
    assert count == 1 and "Android" in labels and "일반 카메라 · 동작 확인 시험" in labels
    until = page["latest"]
    change(t, unit, csrf, until=until, expect=409)
    change(t, unit, csrf, until=until, camera="depth", expect=409)
    for bad in ({"face_camera": "depth"}, {"face_camera": "unavailable"}, {"ipad_depth": True}):
        change(t, unit, csrf, until=until, camera=RGB)
        grant = unit.post("sync", ANDROID)
        assert "lease_until" not in grant and "people" not in grant
        scope = dict(trial=grant["services"]["face_trial"]["id"], profile=face_trial.PROFILE)
        unit.post("trial-gallery", {**scope, "profile": "another-model"}, 422)
        assert (
            "face_trial"
            not in unit.post("sync", {**SYNC, "app_version": "0.6.5", **bad})["services"]
        )
        assert listing(t)["items"][0]["reason"] == "camera"
        change(t, unit, csrf, until=until, camera=RGB, expect=409)
        unit.post("trial-gallery", scope, 403)
        assert "face_trial" not in unit.post("sync", ANDROID)["services"]
        assert listing(t, status="changed")["total"] == 1
        unit.post("trial-gallery", scope, 403)
    for purpose in ("access", "reservation"):
        other, _ = t.pair(t.site, "android", purpose)
        assert "face_trial" not in other.post("sync", ANDROID)["services"]
        assert not listing(t, device_id=other.id)["total"]
        other.post("trial-gallery", scope, 403)


def test_android_approval_does_not_transfer_to_a_replacement_or_a_different_org(trial, app):
    t = make_service(trial)
    old = connect_kiosk(t, app, platform="android")
    csrf = staff(t)
    old.post("sync", ANDROID)
    until = listing(t)["latest"]
    change(t, old, csrf, until=until, camera=RGB)
    grant = old.post("sync", ANDROID)["services"]["face_trial"]
    scope = dict(trial=grant["id"], profile=face_trial.PROFILE)
    form = dict(login="lobby", platform="android", password=secrets.token_urlsafe(22))
    replacement = t.admin("POST", f"/devices/{old.id}/replace", form, 201)
    assert old.post("sync", ANDROID)["action"] == "wipe"
    old.post("trial-gallery", scope, 403)
    invitation = sign_in(app, dict(form, login=replacement["kiosk_login"]))
    new_unit, proof = device(app, t, invitation)
    new_unit.post("pair", proof)
    assert "face_trial" not in new_unit.post("sync", ANDROID)["services"]
    assert listing(t, status="pending")["items"][0]["device_id"] == new_unit.id
    change(t, new_unit, csrf, until=until, camera=RGB)
    new_unit.post("trial-gallery", scope, 403)
    current = {**scope, "trial": new_unit.post("sync", ANDROID)["services"]["face_trial"]["id"]}
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.organizations SET features=array_remove(features,'face') WHERE id=%s",
            (t.org,),
        )
    new_unit.post("trial-gallery", current, 403)
    assert "face_trial" not in new_unit.post("sync", ANDROID)["services"]
    assert listing(t)["items"][0]["reason"] == "features"
    change(t, new_unit, csrf, until=until, camera=RGB, expect=409)
    other = make_service(trial)
    foreign = connect_kiosk(other, app, platform="android")
    foreign.post("sync", ANDROID)
    change(other, foreign, csrf, until=until, camera=RGB)
    foreign.post("trial-gallery", scope, 403)
    foreign.post("trial-gallery", current, 403)


def test_android_only_receives_shared_sface_templates_with_site_rights_and_consent(trial, app):
    t = make_service(trial)
    member = Browser(t).active()
    site = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    phone = connect_kiosk(t, app, platform="ios")
    tablet = connect_kiosk(t, app, "annex", "android", site)
    t.device = phone
    csrf = staff(t)
    apple = {**PHONE, "face_camera": "depth"}
    for unit, sync in ((phone, apple), (tablet, ANDROID)):
        unit.post("sync", sync)
        change(t, unit, csrf, until=listing(t)["latest"], camera=sync["face_camera"])
    source = phone.post("sync", apple)["services"]["face_trial"]["id"]
    dest = tablet.post("sync", ANDROID)["services"]["face_trial"]["id"]
    scope = dict(trial=dest, profile=face_trial.PROFILE)
    t.admin("PUT", f"/people/{member.person}/sites/{site}", t.permission, 204)
    site_only = approval(t, member, source)
    assert phone.post("trial-enroll", site_only)["action"] == "registered"
    set_sharing(t, True)
    assert not tablet.post("trial-gallery", scope)["vectors"]
    phone.post("trial-withdraw", credentials(t, member, source))
    shared = {**approval(t, member, source), "sharing": "organization"}
    assert phone.post("trial-enroll", shared)["action"] == "registered"
    roster = tablet.post("trial-gallery", scope)
    ref = shared["ref"]
    assert roster["vectors"] == {ref: shared["vectors"]}
    set_sharing(t, False)
    assert not tablet.post("trial-gallery", scope)["vectors"]
    set_sharing(t, True)
    t.admin("DELETE", f"/people/{member.person}/sites/{site}", status=204)
    assert not tablet.post("trial-gallery", scope)["vectors"]
    match = dict(trial=dest, ref=ref, checked=roster["checked"], ticket=roster["tickets"][ref])
    assert tablet.post("trial-attend", match)["action"] == "disabled"
    assert t.admin("GET", "/visits")["total"] == 0

    # Even a second organization with sharing enabled and its own active
    # Android permit cannot see the consented source roster or reuse its ticket.
    other = make_service(trial)
    set_sharing(other, True)
    foreign = connect_kiosk(other, app, platform="android")
    foreign.post("sync", ANDROID)
    change(other, foreign, csrf, until=listing(other)["latest"], camera=RGB)
    foreign_id = foreign.post("sync", ANDROID)["services"]["face_trial"]["id"]
    foreign_scope = dict(trial=foreign_id, profile=face_trial.PROFILE)
    assert not foreign.post("trial-gallery", foreign_scope)["vectors"]
    foreign.post("trial-attend", {**match, "trial": foreign_id}, 403)
