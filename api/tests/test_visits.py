import secrets
from uuid import UUID

from facepass.manage import create_admin
from facepass.security import epoch
from tests.support import ADMIN, SYNC, Trial


def make_service(trial, purpose="attendance"):
    return Trial(trial.http, trial.cfg, trial.authority, platform="ios", purpose=purpose)


def mint(t):
    return t.admin(
        "POST", "/devices/" + t.device.id + "/operator-key", {"valid_until": epoch() + 86400}, 201
    )["key"]


def test_administrator_activation_and_identity(trial):
    t = make_service(trial)
    d = t.device
    path = "/devices/" + d.id + "/operator-key"
    code = mint(t)
    assert len(code) == 6
    bad = "1" * 6 if code != "1" * 6 else "2" * 6
    for _ in range(5):
        assert d.post("operator", {"key": bad})["action"] == "rejected"
    assert d.post("operator", {"key": code})["action"] == "rejected"
    code = mint(t)
    grant = d.post("operator", {"key": code})
    assert grant["action"] == "unlocked" and grant["can_enroll"] is False
    body = {"name": "가상 사용자", "affiliation": "기획팀", "grant": grant["grant"]}
    other, _ = t.pair(t.site, "ipados", "attendance")
    assert other.post("operator", {"key": code})["action"] == "rejected"
    assert other.post("register", body)["action"] == "rejected"
    assert d.post("register", body)["action"] == "registered"
    assert d.post("register", body)["action"] == "rejected"
    people = t.admin("GET", "/people?q=기획팀")
    assert people["total"] == 1 and people["items"][0]["permissions"][0]["service_only"]
    assert people["items"][0]["affiliation"] == "기획팀"
    assert people["items"][0]["permissions"][0]["enrolled"] is False
    body["grant"] = d.post("operator", {"key": code})["grant"]
    assert d.post("register", body)["action"] == "exists"
    body.update(name="두 번째", grant=d.post("operator", {"key": code})["grant"])
    assert d.post("register", body)["action"] == "registered"
    assert t.admin("GET", "/people?q=기획팀")["total"] == 2
    body["grant"] = d.post("operator", {"key": code})["grant"]
    t.admin("DELETE", path, status=204)
    assert d.post("register", body)["action"] == "rejected"
    assert f'"{code}"' not in t.http.get(ADMIN + "/audit").text
    assert body["grant"] not in t.http.get(ADMIN + "/devices").text
    account = secrets.token_urlsafe(20)
    create_admin(t.slug, "reader", account, "auditor", UUID(t.site))
    t.login("reader", account)
    t.admin("POST", path, {"valid_until": epoch() + 2000}, 403)


def test_enrollment_only_after_signed_approval(trial):
    t = make_service(trial)
    code = mint(t)
    body = {"name": "가상 사용자", "affiliation": "연구소", "consent_ref": "TEST-0001"}
    d = t.device
    body["grant"] = d.post("operator", {"key": code})["grant"]
    assert d.post("register", body)["action"] == "unavailable"
    t.authorize()
    grant = d.post("operator", {"key": code})
    assert grant["can_enroll"]
    response = d.post("register", {**body, "grant": grant["grant"]})
    data = t.enrollment()
    data["ticket"] = response["ticket"]
    assert d.post("enroll", data)["action"] == "enrolled"
    assert len(d.post("sync", SYNC)["people"]) == 1
    door, _ = t.pair(t.site, "android", "access")
    door.post("sync", SYNC)
    t.admin("POST", f"/devices/{door.id}/integrity", t.integrity(door))
    assert door.post("sync", SYNC)["people"] == []


def test_face_attendance_is_site_day_unique(trial):
    from concurrent.futures import ThreadPoolExecutor

    t = make_service(trial)
    t.authorize()
    t.enroll()
    t.admin(
        "PUT",
        "/people/" + t.person,
        {
            "name": "시험 사용자",
            "affiliation": "가상 소속",
            "employee_no": "TEST01",
            "enabled": True,
        },
    )
    assert not any(
        "name" in person or "affiliation" in person for person in t.lease.get("people", [])
    )
    with ThreadPoolExecutor(max_workers=4) as executor:
        replies = list(executor.map(lambda _: t.device.post("decide", t.event()), range(4)))
    assert sorted(x["reason"] for x in replies) == ["already_attended"] * 3 + ["attended"]
    assert sum(r["action"] == "allow" for r in replies) == 1
    assert [r["welcome"] for r in replies if "welcome" in r] == [
        {"name": "시험 사용자", "affiliation": "가상 소속"}
    ]
    assert all("welcome" not in r for r in replies if r["action"] == "deny")
    page = t.admin("GET", "/visits?purpose=attendance&q=시험")
    assert page["total"] == 1 and page["items"][0]["method"] == "face"
    assert t.admin("GET", "/dashboard")["attendance"] == 1
    t.admin("POST", "/visits", dict(site_id=t.site, user_id=t.person, confirmed=True), 409)
    offline = t.event(mode="offline")
    t.device.post("history", {"events": [offline]})
    assert t.admin("GET", "/visits")["total"] == 1
    second = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    t.admin("PUT", f"/people/{t.person}/sites/{second}", t.permission, 204)
    t.admin("POST", "/visits", dict(site_id=second, user_id=t.person, confirmed=True), 201)
    assert t.admin("GET", "/visits?site_id=" + second)["items"][0]["method"] == "operator"
    assert t.admin("GET", "/dashboard")["attendance"] == 2
    assert t.admin("GET", "/dashboard?site_id=" + second)["manual"] == 1
    assert all(a["site_id"] == second for a in t.admin("GET", "/audit?site_id=" + second))


def test_reservation_and_reconciliation(trial):
    t = make_service(trial, "reservation")
    t.authorize()
    t.enroll()
    assert t.lease["offline_until"] <= t.lease["issued_at"]
    d = t.device
    assert d.post("decide", t.event())["reason"] == "no_reservation"
    params = dict(
        site_id=t.site,
        user_id=t.person,
        service="오전 강좌",
        starts=epoch() - 20,
        ends=epoch() + 120,
    )
    first = t.admin("POST", "/reservations", params, 201)
    t.admin("POST", "/reservations", params, 409)
    t.admin("DELETE", "/reservations/" + first["id"], status=204)
    assert d.post("decide", t.event())["reason"] == "no_reservation"
    second = t.admin("POST", "/reservations", params, 201)
    assert d.post("decide", t.event())["reason"] == "redeemed"
    assert d.post("decide", t.event())["reason"] == "already_used"
    t.admin("DELETE", "/reservations/" + second["id"], status=409)
    assert t.admin("GET", "/visits")["items"][0]["service"] == "오전 강좌"
    assert t.admin("GET", "/dashboard")["redeemed"] == 1
    assert t.admin("GET", "/reservations?q=강좌")["total"] == 2
    no_leak = Trial(t.http, t.cfg, t.authority)
    assert no_leak.admin("GET", "/visits")["total"] == 0
    no_leak.admin("DELETE", "/reservations/" + second["id"], status=404)


def test_manual_checks_and_report_integrity(trial):
    import os

    import psycopg

    from facepass.db import bind

    t = make_service(trial, "reservation")
    params = dict(
        site_id=t.site, user_id=t.person, service="가상 상담", starts=epoch() - 2, ends=epoch() + 90
    )
    booking = t.admin("POST", "/reservations", params, 201)
    manual = dict(site_id=t.site, user_id=t.person, confirmed=True, reservation_id=booking["id"])
    t.admin("POST", "/visits", {**manual, "confirmed": False}, 422)
    assert t.admin("POST", "/visits", manual, 201)["result"] == "redeemed"
    t.admin("POST", "/visits", manual, 409)
    assert t.admin("GET", "/reservations")["items"][0]["used_at"]
    assert t.admin("GET", "/visits")["items"][0]["method"] == "operator"
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        bind(db, UUID(t.org))
        db.execute("UPDATE fp.visits SET moment=moment-1 WHERE org_id=%s", (t.org,))
    t.admin("GET", "/visits", status=409)


def test_signed_model_size_and_retired_site_admin(trial):
    import hashlib

    from facepass.security import decode

    t = trial
    model = b"0000TFL3" + bytes(128 * 1024)
    t.profile["pad_hash"] = hashlib.sha256(model).hexdigest()
    (t.cfg.models / (t.profile["pad_hash"] + ".tflite")).write_bytes(model)
    t.authorize()
    response = t.device.post("model", {"kind": "pad", "version": t.profile["version"]})
    assert decode(response["data"]) == model
    t.admin("POST", f"/devices/{t.device.id}/integrity", t.proof, 403)
    extra = t.admin("POST", "/sites", {"name": "폐점 예정"}, 201)["id"]
    account = secrets.token_urlsafe(20)
    create_admin(t.slug, "retire", account, "manager", UUID(extra))
    t.admin("DELETE", "/sites/" + extra, status=204)
    res = t.http.post(
        ADMIN + "/login", json={"organization": t.slug, "login": "retire", "password": account}
    )
    assert res.status_code == 401


def test_six_digit_operator_and_default_scope(trial):
    t = make_service(trial)
    code = "0" + f"{secrets.randbelow(10**5):05d}"
    path = f"/devices/{t.device.id}/operator-key"
    params = {"valid_until": epoch() + 3000, "lifetime_minutes": 5}
    for invalid in [code[:-1], code + "0", int(code), "가" + code[1:], "１２３４５６"]:
        t.admin("POST", path, {**params, "key": invalid}, 422)
    issued = t.admin("POST", path, {**params, "key": code}, 201)
    assert issued["key"] == code
    assert t.device.post("operator", {"key": code})["action"] == "unlocked"
    device = next(d for d in t.admin("GET", "/devices") if d["id"] == t.device.id)
    assert device["operator_expires"] == issued["expires_at"] and not device["operator_locked"]
    assert "key" not in device and "key_hash" not in device
    t.admin("POST", f"/devices/{t.device.id}/command", {"command": "block"})
    t.admin("POST", f"/devices/{t.device.id}/command", {"command": "resume"})
    assert t.device.post("operator", {"key": code})["action"] == "rejected"
    permission = {key: value for key, value in t.permission.items() if key != "service_only"}
    t.admin(
        "POST",
        "/people",
        {"site_id": t.site, "name": "신규", "employee_no": "SRV", "permission": permission},
        201,
    )
    assert t.admin("GET", "/people?q=SRV")["items"][0]["permissions"][0]["service_only"]


def test_manual_service_export_and_chart(trial):
    from io import BytesIO
    from zipfile import ZipFile

    t = make_service(trial)
    t.admin(
        "PUT",
        "/people/" + t.person,
        {"name": "=4+3", "affiliation": "테스트", "employee_no": "SAFE"},
    )
    t.admin("POST", "/visits", {"site_id": t.site, "user_id": t.person, "confirmed": True}, 201)
    dashboard = t.admin("GET", "/dashboard")
    assert sum(x["attendance"] for x in dashboard["visit_hours"]) == 1
    response = t.http.get(ADMIN + "/visits.xlsx?purpose=attendance&q=테스트")
    assert response.status_code == 200
    with ZipFile(BytesIO(response.content)) as book:
        assert b"=4+3" in book.read("xl/sharedStrings.xml")
        assert b"<f>" not in book.read("xl/worksheets/sheet1.xml")
    assert t.admin("GET", "/audit")[0]["action"] == "visits.exported"
    pw = secrets.token_urlsafe(20)
    create_admin(t.slug, "reader", pw, "auditor", UUID(t.site))
    t.login("reader", pw)
    assert t.http.get(ADMIN + "/visits.xlsx").status_code == 403
