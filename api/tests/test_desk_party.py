"""Signed commands carry only a draft handle; personal entries never leave the server again."""

from uuid import UUID, uuid4

from facepass import applications, booking_rules, desk_applications, desk_party
from facepass.db import bind
from tests.test_applications import resource
from tests.test_booking_rules import BASE, HOUR, configure, rules
from tests.test_desk import CONTACT, Desk, station
from tests.test_desk_calendar import select, slots


def start(t, patch):
    for mod in (applications, booking_rules, desk_applications):
        patch.setattr(mod, "epoch", lambda: BASE + 8 * HOUR + 60)
    ref = resource(t, units=10)
    configure(t, rules(roster={"mode": "mixed", "maximum": 2, "youth_per_leader": 8}), ref)
    desk = Desk(station(t))
    desk.go("장소 대관")
    setup = desk.go("연습실")
    assert next(f for f in setup["fields"] if f["key"] == "quantity")["maximum"] == 3

    def req(q):
        return dict(desk.args(quantity=str(q), minutes="60"), command=setup["picker"])

    assert desk.d.post("desk", req(4))["action"] == "rejected"
    grid = slots(desk, req(3))
    page = select(desk, grid, 570)
    assert page["action"] == "desk", page.get("reason")
    desk.page = page["page"]
    return desk, ref


def draft(t):
    with t.http.app.state.pool.connection() as db:
        bind(db, UUID(t.org), UUID(t.site))
        return db.execute("SELECT * FROM room_party_drafts WHERE site_id=%s", (t.site,)).fetchone()


def test_private_progress_and_editing(trial, monkeypatch):
    t = trial
    desk, ref = start(t, monkeypatch)
    assert desk.go("일반 · 회원 확인")["fields"][0]["type"] == "secret"
    desk.go("역할 다시 선택")
    assert desk.go("청소년")["fields"][0]["type"] == "select"
    first = desk.args("확인", band="7~12세")
    assert desk.go("확인", band="7~12세")["title"] == "동반자 2 / 2"
    assert desk.d.post("desk", first)["action"] == "rejected"
    desk.go("일반")
    name = "가상 동반인"
    out = desk.go("확인", name=name)
    assert name not in str(out) and name not in str(draft(t))
    assert desk.d.post("desk", desk.args("신청하기", **CONTACT))["action"] == "rejected"
    args = desk.args("신청하기", **CONTACT, party_confirmed="확인")
    assert "인솔자" in desk.d.post("desk", args)["reason"]
    desk.go("동반자 수정")
    desk.go("2 · 일반")
    f = desk.go("인솔자")
    assert [k["key"] for k in f["fields"]] == ["name", "phone"]
    out = desk.go("확인", name=name, phone="010-0000-1234")
    assert name not in str(out) and "01000001234" not in str(out)
    request = desk.args("신청하기", **CONTACT, party_confirmed="확인")
    result = desk.d.post("desk", request)
    assert result["action"] == "desk" and result["page"]["finished"]
    assert draft(t) is None
    assert desk.d.post("desk", request)["page"] == result["page"]
    assert desk.d.post("desk", dict(request, request_id=str(uuid4())))["action"] == "rejected"


def test_home_restart_expiry_and_changed_settings(trial, monkeypatch):
    t = trial
    desk, ref = start(t, monkeypatch)
    ref_id = draft(t)["ref"]
    with t.http.app.state.pool.connection() as db:
        for org, site in ((uuid4(), None), (UUID(t.org), uuid4())):
            bind(db, org, site)
            assert not db.execute(
                "SELECT 1 FROM room_party_drafts WHERE ref=%s", (ref_id,)
            ).fetchone()
    cmd = desk.args("일반")
    desk.go()
    assert draft(t) is None
    assert desk.d.post("desk", cmd)["action"] == "rejected"
    desk.go("장소 대관")
    setup = desk.go("연습실")
    grid = slots(desk, dict(desk.args(quantity="3", minutes="60"), command=setup["picker"]))
    desk.page = select(desk, grid, 570)["page"]
    late = desk.args("청소년")
    with monkeypatch.context() as patch:
        patch.setattr(desk_party, "epoch", lambda: 10**11)
        assert desk.d.post("desk", late)["action"] == "rejected"
    desk.go("일반")
    desk.go("확인", name="동반 1")
    desk.go("일반")
    configure(t, rules(roster={"mode": "members"}), ref, revision=1)
    changed = desk.d.post("desk", desk.args("확인", name="동반 2"))
    assert changed["action"] == "rejected" and "규칙" in changed["reason"]


def test_review_across_pages_with_no_personal_fields(trial, monkeypatch):
    for mod in (applications, booking_rules, desk_applications):
        monkeypatch.setattr(mod, "epoch", lambda: BASE + 8 * HOUR + 60)
    ref = resource(trial, units=8)
    configure(trial, rules(roster={"mode": "simple", "adult": []}), ref)
    desk = Desk(station(trial))
    desk.go("장소 대관")
    setup = desk.go("연습실")
    request = dict(desk.args(quantity="8", minutes="60"), command=setup["picker"])
    desk.page = select(desk, slots(desk, request), 570)["page"]
    for n in range(1, 8):
        assert desk.page["title"] == f"동반자 {n} / 7"
        assert desk.go("일반")["fields"] == []
        desk.go("확인")

    first = desk.go("동반자 수정")
    assert [a["label"] for a in first["actions"]] == [
        *(f"{n} · 일반" for n in range(1, 7)),
        "다음 명단",
        "신청서로 돌아가기",
    ]
    stale = desk.args("다음 명단")
    last = desk.go("다음 명단")
    assert [a["label"] for a in last["actions"]] == ["7 · 일반", "이전 명단", "신청서로 돌아가기"]
    desk.go("7 · 일반")
    desk.go("청소년")
    desk.go("확인", band="13~15세")
    assert desk.d.post("desk", stale)["action"] == "rejected"
    desk.go("동반자 수정")
    last = desk.go("다음 명단")
    assert last["actions"][0]["label"] == "7 · 청소년"
    assert "13~15세" not in str(last)
    desk.go("이전 명단")
    desk.go("신청서로 돌아가기")
    assert desk.go("신청하기", **CONTACT, party_confirmed="확인")["finished"]
    assert draft(trial) is None
