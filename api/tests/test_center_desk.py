"""Signed kiosk visits, age-aware public enrollment and confirmed rosters."""

import re
from concurrent.futures import ThreadPoolExecutor
from secrets import token_hex

from facepass import center_usage, desk_center
from tests.test_center_members import db, enable, join, profile
from tests.test_center_spaces import clock, request, slot, space
from tests.test_desk import Desk, station
from tests.test_web_members import codes


def at(patch, now):
    clock(patch, now)
    for mod in (center_usage, desk_center):
        patch.setattr(mod, "epoch", lambda: now)


def by_number(d, b):
    desk = Desk(d)
    desk.go("장소 대관")
    desk.go("회원번호")
    confirm = desk.go("확인하기", center_number=b.number)
    assert confirm["stage"] == "center-confirm"
    assert b.number not in str(confirm) and b.profile["name"] not in str(confirm)
    desk.go("네, 본인이에요")
    return desk


def actual(t):
    with db() as conn:
        return conn.execute(
            "SELECT count(*) FROM fp.center_participants WHERE org_id=%s AND actual", (t.org,)
        ).fetchone()[0]


def test_sign_up_without_phone_and_guardian_wait(trial):
    t = trial
    enable(t)
    d = station(t)
    for years, login in [(9, "test-youth"), (14, "test-teen")]:
        desk = Desk(d)
        desk.go("회원가입")
        birth = profile(years)["birth"].replace("-", "")
        page = desk.go("다음", center_birth=birth)
        assert birth not in str(page)
        secret = token_hex(8)
        fields = dict(
            center_name="정회원",
            center_gender="여",
            center_resident="예",
            center_login=login,
            center_password=secret,
            center_repeat=secret,
            agreed="확인",
        )
        if years == 9:
            result = desk.go("승인 신청", **fields, guardian_name="정보호", guardian_relation="부")
            assert (
                result["finished"]
                and "대기" in result["title"]
                and "회원번호 " not in result["detail"]
            )
        else:
            args = desk.args("회원가입 완료", **fields)
            result = d.post("desk", args)["page"]
            assert d.post("desk", args)["page"] == result
            assert result["stage"] == "center-enrolled"
            number = re.search(r"회원번호 ([0-9]{8})", result["detail"])[1]
            with db() as conn:
                assert not conn.execute(
                    "SELECT 1 FROM fp.desk_results WHERE org_id=%s AND outcome::text LIKE %s",
                    (t.org, "%" + number + "%"),
                ).fetchone()


def test_visit_compares_reservations_and_actual_and_ends(trial, monkeypatch):
    t = trial
    enable(t)
    other = join(t, "friend", "박동행")
    absent = join(t, "absent", "윤불참")
    b = join(t)
    r = space(t)
    start = slot(t, monkeypatch)
    guests = [{"name": p.profile["name"], "number": p.number} for p in (other, absent)]
    b.send("POST", "applications", request(b, r, start, guests=guests), 201)
    at(monkeypatch, start + 599)
    d = station(t)
    desk = by_number(d, b)
    page = desk.go("열린방")
    assert "예약 3명" in page["detail"] and actual(t) == 0
    guest = next(a["label"] for a in page["actions"] if "참석 추가 · 박" in a["label"])
    desk.go(guest)
    desk.go("실제 이용자 2명 확인")
    args = desk.args("이용 시작")
    res = d.post("desk", args)
    assert res["page"]["finished"] and d.post("desk", args)["page"] == res["page"]
    assert actual(t) == 2
    at(monkeypatch, start + 700)
    assert by_number(d, absent).page["actions"][0]["unavailable"]
    desk = by_number(d, b)
    desk.go("열린방")
    assert desk.go("이용 종료")["finished"]
    assert actual(t) == 2


def test_missed_transition_walk_in_and_late_stale_checkin(trial, monkeypatch):
    t = trial
    enable(t)
    visitor = join(t, "other")
    b = join(t)
    r = space(t)
    start = slot(t, monkeypatch)
    b.send("POST", "applications", request(b, r, start), 201)
    at(monkeypatch, start + 599)
    d = station(t)
    other = station(t)
    assert by_number(other, visitor).page["actions"][0]["unavailable"]
    desk = by_number(d, b)
    desk.go("열린방")
    desk.go("실제 이용자 1명 확인")
    at(monkeypatch, start + 600)
    outcome = d.post("desk", desk.args("이용 시작"))
    assert outcome["action"] != "desk" and actual(t) == 0
    desk = by_number(other, visitor)
    desk.go("열린방")
    desk.go("11:00까지")
    desk.go("동반 회원 추가")
    desk.go("명단에 추가", center_name=b.profile["name"], center_number=b.number)
    desk.go("실제 이용자 2명 확인")
    assert desk.go("이용 시작")["finished"] and actual(t) == 2


def test_qr_name_lookup_and_concurrent_empty_room(trial, monkeypatch):
    t = trial
    enable(t)
    first = join(t, "alpha-team", "김하나")
    b = join(t)
    raw = codes(monkeypatch)
    b.send("POST", "qr")
    space(t)
    start = slot(t, monkeypatch)
    at(monkeypatch, start + 120)
    d = station(t)
    one = Desk(d)
    one.grant = d.post("member-qr", {"code": raw[0], "intent": "service"})["grant"]
    one.go()
    page = one.go("장소 대관")
    assert page["stage"] == "center-confirm"
    two = Desk(station(t))
    two.go("장소 대관")
    two.go("이름과 생년월일")
    two.go(
        "확인하기",
        center_name=first.profile["name"],
        center_birth=first.profile["center"]["birth"].replace("-", ""),
    )
    for desk in (one, two):
        desk.go("네, 본인이에요")
        desk.go("열린방")
        desk.go("11:00까지")
        desk.go("실제 이용자 1명 확인")

    def confirm(desk):
        return desk.d.post("desk", desk.args("이용 시작"))["action"] == "desk"

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sum(pool.map(confirm, [one, two])) == 1
    assert actual(t) == 1
