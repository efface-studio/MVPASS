"""Exercise opt-in and policy changes through operator and member routes."""

from facepass.features import MODULES
from facepass.security import epoch
from facepass.service_policy import YOUTH_PRESET
from tests.test_center_members import account, child, db, enable, join, profile
from tests.test_center_spaces import request, slot, space
from tests.test_center_stats import export, fields, visit
from tests.test_desk import Desk, station
from tests.test_platform_console import BASE, change, staff
from tests.test_web_members import Browser, options


def update(t, *, extra=None, without=(), expect=200, **settings):
    headers = staff(t)
    url = f"{BASE}/organizations/{t.org}"
    before = t.http.get(url, headers=headers).json()["organization"]
    features = [x for x in before["features"] if x not in without] + (extra or [])
    data = change(before, features=features, operations={**before["operations"], **settings})
    reply = t.http.put(url, json=data, headers=headers)
    assert reply.status_code == expect
    return reply.json()


def test_legacy_member_enrolls_in_place_and_keeps_staff_profile(trial):
    t = trial
    b = Browser(t).active()
    update(t, extra=["member_profile"], area="서구", pending_days=7)
    b.login()
    assert b.send("GET", "profile")["state"] == "incomplete"
    b.send("POST", "profile", profile(), 409)
    data = dict(profile(), area="서구", pending_days=7)
    result = b.send("POST", "profile", data)
    assert result["state"] == "active" and len(result["number"]) == 8
    b.send("POST", "profile", data, 409)
    active = t.admin("GET", f"/members/{t.site}?pending=false")["items"][0]
    assert (
        active["linked"]
        and active["member_number"] == result["number"]
        and active["employee_no"] == b.auth["login"]
    )
    b.send("POST", "withdraw", {**b.auth, "agree": True}, 204)
    assert b.send("GET", "session") is None
    with db() as c:
        assert c.execute(
            "SELECT 1 FROM fp.users WHERE org_id=%s AND id=%s", (t.org, b.person)
        ).fetchone()
        assert not c.execute(
            "SELECT 1 FROM fp.center_profiles WHERE org_id=%s", (t.org,)
        ).fetchone()


def test_supplementary_guardian_denial_does_not_revoke_existing_login(trial):
    t = trial
    b = Browser(t).active()
    enable(t)
    data = child(t).profile["center"]
    b.login()
    assert b.send("POST", "profile", data) == {"state": "pending"}
    b.send("POST", "profile", profile(), 409)
    route = f"/members/{t.site}"
    row = t.admin("GET", route)["items"][0]
    assert row["linked"] and row["guardian"]
    path = route + "/" + row["id"]
    assert t.admin("POST", path + "/review")["channel"] == "existing"
    t.admin("DELETE", path + "?pending=true", status=204)
    assert b.send("GET", "profile")["state"] == "incomplete"
    b.send("POST", "profile", data)
    result = t.admin(
        "POST",
        path + "/guardian",
        {"method": "signed_form", "reference": "확인서-12", "verified": True},
    )
    assert b.send("GET", "profile")["number"] == result["number"]
    assert not t.admin("GET", route)["items"]


def test_optional_registration_only_without_room_product(trial):
    t = trial
    options(t)
    settings = dict(area="북구", guardian_age=16, pending_days=2, signup_title="새 회원 등록")
    update(t, extra=["member_profile", "kiosk_join"], without=["room", "room_rules"], **settings)
    b = account(t)
    config = b.send("GET", "signup")[0]
    assert all(config[k] == settings[k] for k in ("area", "guardian_age", "pending_days"))
    b.send(
        "POST",
        "signup",
        dict(b.profile, center=dict(profile(15), area="북구", pending_days=2)),
        422,
    )
    d = Desk(station(t))
    assert "장소 대관" not in [a["label"] for a in d.page["actions"]]
    assert d.go("회원가입")["title"] == "새 회원 등록"
    screen = d.go("다음", center_birth=profile(15)["birth"].replace("-", ""))
    assert "법정대리인" in screen["title"] and "북구" in str(screen) and "2일" in str(screen)
    applicant = child(t)
    applicant.profile["center"].update(area="북구", pending_days=2)
    ref = applicant.signup()
    update(t, pending_days=30)
    with db() as conn:
        conn.execute(
            "UPDATE fp.web_members SET requested_at=%s WHERE org_id=%s AND id=%s",
            (epoch() - 2 * 86400, t.org, ref),
        )
    t.admin("POST", f"/members/{t.site}/{ref}/review", status=404)


def test_old_geography_not_relabeled_or_overwritten_on_correction(trial, monkeypatch):
    t = trial
    b, _, _, path, stats = visit(t, monkeypatch)
    update(t, area="동구", age_limits=[5, 10, 15, 20, 25], report_format="general")
    b.login()
    b.send("POST", "residency", dict(area="중구", resident=False, agree=True), 422)
    b.send("POST", "residency", dict(area="동구", resident=False, agree=False), 422)
    assert (
        b.send("POST", "residency", dict(area="동구", resident=False, agree=True))["area"] == "동구"
    )
    row = t.admin("GET", path)
    t.admin(
        "POST",
        path + "/correction",
        {
            **fields(row),
            "finished_at": row["finished_at"] - 10,
            "attendees": [{"key": row["attendees"][0]["key"]}],
            "reason": "확인 후 수정",
        },
    )
    chosen = t.admin("GET", stats)
    assert chosen["area"] == "중구" and not chosen["policies"][0]["current"]
    assert chosen["rows"][0]["local"] == 1 and chosen["bands"][0] == "7세 이하"
    head, data = export(t, stats + "&policy=" + chosen["selected"])
    assert head[5] == "거주 기준" and data[5:8] == ["중구", "1", "0"]
    t.admin("GET", stats + "&policy=unknown", status=409)
    update(t, without=["facility_csv", "facility_correct"])
    t.admin("GET", stats + "&output=csv", status=403)
    t.admin("GET", path, status=403)
    assert t.admin("GET", stats)["rows"][0]["total"] == 1


def test_facility_variants_and_retirement_guard(trial, monkeypatch):
    t = trial
    enable(t)
    update(
        t,
        without=["facility_party", "facility_walkin", "kiosk_join", "facility_blocks"],
        birth_lookup=False,
        release_minutes=7,
        interval=30,
    )
    b = join(t)
    r = space(t)
    d = Desk(station(t))
    assert all(a["label"] != "회원가입" for a in d.page["actions"])
    assert [a["label"] for a in d.go("장소 대관")["actions"]] == ["회원번호"]
    start = slot(t, monkeypatch)
    b.send(
        "POST",
        "applications",
        request(b, r, start, guests=[dict(name="가상회원", number="12345678")]),
        403,
    )
    b.send("POST", "applications", request(b, r, start), 201)
    update(t, without=MODULES, expect=409)


def test_invalid_policy_inputs_and_off_by_default(trial):
    t = trial
    for invalid in (
        dict(interval=17),
        dict(weekly=[None] * 7),
        dict(weekly=[{"start": 900, "end": 600}] * 7),
        dict(guardian_age=13),
        dict(pending_days=31),
        dict(same_day=False, advance_days=0),
        dict(age_limits=[7, 12, 14, 13, 19]),
        dict(walk_min=17, walk_max=16),
        dict(facility_title="프로그램"),
        dict(area=""),
        dict(report_format="center", age_limits=[4, 8, 12, 16, 24]),
    ):
        update(t, extra=["member_profile"], expect=422, **invalid)
    assert not set(MODULES).intersection(t.admin("GET", "/me")["features"])
    updated = update(t, extra=list(MODULES), **YOUTH_PRESET.model_dump(mode="json"))
    assert set(MODULES).issubset(updated["features"])


def test_reservation_snapshot_survives_default_changes(trial, monkeypatch):
    from tests.test_center_desk import at, by_number

    t = trial
    enable(t)
    b = join(t)
    room = space(t, hours=3)
    start = slot(t, monkeypatch)
    b.send("POST", "applications", request(b, room, start, hours=3), 201)
    at(monkeypatch, start - 15 * 60)
    d = station(t)
    assert "내 예약" in by_number(d, b).page["actions"][0]["availability"]
    update(t, weekly=[None] + [{"start": 720, "end": 960}] * 6, release_minutes=1)
    at(monkeypatch, start + 9 * 60)
    desk = by_number(d, b)
    assert "내 예약" in desk.page["actions"][0]["availability"]
    desk.go("열린방")
    desk.go("실제 이용자 1명 확인")
    assert desk.go("이용 시작")["finished"]


def test_partial_booking_counts_against_walkin_budget(trial, monkeypatch):
    from tests.test_center_desk import at, by_number

    t = trial
    enable(t)
    update(t, interval=30, free_current=0, walk_hours=1)
    b = join(t)
    room = space(t)
    start = slot(t, monkeypatch)
    b.send(
        "POST",
        "applications",
        dict(request(b, room, start + 3 * 3600), ends=start + 3 * 3600 + 1800),
        201,
    )
    at(monkeypatch, start + 10)
    desk = by_number(station(t), b)
    assert [a["label"] for a in desk.go("열린방")["actions"]] == ["10:30까지", "11:00까지"]
    desk.go("10:30까지")
    desk.go("실제 이용자 1명 확인")
    assert desk.go("이용 시작")["finished"]
    at(monkeypatch, start + 1800)
    assert by_number(station(t), b).page["actions"][0]["unavailable"]
