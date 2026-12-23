"""Synthetic, signed kiosk requests. No real applicant data or device identifiers."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from uuid import uuid4

from facepass import applications, booking_rules, desk_applications, resource_preview
from facepass.resource_policy import KST
from tests.test_applications import resource
from tests.test_booking_rules import BASE, HOUR, configure, rules
from tests.test_event_queue import open_queue
from tests.test_forms import event
from tests.test_rental_rules import configure as rental_settings
from tests.test_rental_rules import policy
from tests.test_resource_preview import scenario
from tests.test_web_members import Browser

CONTACT = {"name": "예시회원", "phone": "01000000000", "consent": "확인"}


def station(t, site=None):
    site = site or t.site
    t.admin("PUT", "/portals/" + site + "/kiosk", {"enabled": True})
    return t.pair(site, "android", "attendance")[0]


class Desk:
    def __init__(self, d, account=None):
        self.d = d
        self.grant = (
            d.post("member-login", {**account.auth, "intent": "service"})["grant"]
            if account
            else None
        )
        self.page = self.go()

    def args(self, label=None, **values):
        command = ""
        if label:
            command = next(
                (a["command"] for a in self.page["actions"] if a["label"] == label), None
            )
            assert command, [a["label"] for a in self.page["actions"]]
        return {
            "grant": self.grant,
            "command": command,
            "values": values,
            "request_id": str(uuid4()),
        }

    def go(self, label=None, **values):
        response = self.d.post("desk", self.args(label, **values))
        assert response["action"] == "desk", response.get("reason")
        self.page = response["page"]
        return self.page

    def lookup(self, ticket):
        self.go()
        self.go("접수번호로 조회")
        return self.go("확인하기", ticket=ticket)


def settings(t, **changes):
    return t.admin("PUT", "/desk-settings/" + t.site, {"revision": 0, "settings": changes})


def totals(t):
    now = datetime.now(KST)
    report = t.admin(
        "GET", f"/performance?site_id={t.site}&year={now.year}&quarter={(now.month - 1) // 3 + 1}"
    )
    return {r["name"]: r["total"] for r in report["rows"]}


def test_kiosk_visual_catalog_and_scoped_schedules(trial):
    t = trial
    d = station(t)
    desk = Desk(d)
    for kind, title, name, photo in (
        ("room", "장소 대관", "연습실", "dance-studio"),
        ("item", "물품 대여", "빔프로젝터", "beam-projector"),
    ):
        asset = {"site_id": t.site, "kind": kind, "name": name, "units": 5, "photo": photo}
        t.admin("POST", "/resources", {**asset, "photo": "https://invalid/other"}, 422)
        t.admin("POST", "/resources", asset, 201)
        t.admin("POST", "/resources", {**asset, "name": "중지", "enabled": False}, 201)
        catalog = desk.go(title)
        assert catalog["stage"] == "catalog" and catalog["kind"] == kind
        [choice] = catalog["actions"]
        assert choice["photo"] == photo and "5" in choice["availability"]
        assert not choice["detail"]
        assert photo not in choice["command"] and not choice["submit"]
        setup = desk.go(name)
        assert setup["photo"] == photo and setup["stage"] == "schedule"
        qty = next(item for item in setup["fields"] if item["key"] == "quantity")
        assert (qty["minimum"], qty["maximum"], qty["increment"]) == (1, 5, 1)
        desk.go()
    workshop = event(t)
    catalog = desk.go("행사 신청")
    [choice] = catalog["actions"]
    assert choice["starts"] == workshop["starts"] and choice["ends"] == workshop["ends"]
    assert choice["location"] == workshop["location"] and choice["availability"] == "잔여 12명"
    assert choice["photo"] == "robot-workshop"
    assert choice["location"] in choice["detail"]
    assert choice["availability"] not in choice["detail"]
    form = desk.go(workshop["name"])
    assert form["stage"] == "apply" and form["photo"] == choice["photo"]


def test_guest_group_capacity_concurrent_retry_and_checkout(trial):
    t = trial
    devices = [station(t), station(t)]
    settings(t, guest_visits=True, groups=True, max_party=10, demographics=True, capacity=5)
    t.admin("PUT", "/desk-settings/" + t.site, {"revision": 0, "settings": {}}, 409)
    desks = [Desk(d) for d in devices]
    for desk in desks:
        desk.go("비회원·단체 입장")
        assert (
            desk.d.post("desk", desk.args("입장하기", count="4", count0="2"))["action"]
            == "rejected"
        )
    requests = [desk.args("입장하기", count="4", count0="2", count3="2") for desk in desks]
    devices[0].post("desk", requests[1], 403)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda i: devices[i].post("desk", requests[i]), range(2)))
    assert sorted(r["action"] for r in results) == ["desk", "rejected"]
    winner = next(i for i, r in enumerate(results) if r["action"] == "desk")
    page = results[winner]["page"]
    assert devices[winner].post("desk", requests[winner])["page"] == page
    assert devices[winner].post("desk", {**requests[winner], "values": {}})["action"] == "rejected"
    assert len(page["ticket"]) == 12 and totals(t)["현장 입장 인원"] == 4
    stats = t.admin("GET", "/desk-visits/" + t.site)
    assert stats["current"] == 4 and stats["items"][0]["distribution"][3] == 2
    other = station(t, t.admin("POST", "/sites", {"name": "다른 지점"}, 201)["id"])
    assert "조회 가능한 번호가 없습니다" in Desk(other).lookup(page["ticket"])["detail"]
    second = desks[1 - winner]
    assert second.lookup(page["ticket"])["title"] == "이용 중"
    assert second.go("퇴장하기")["title"] == "퇴장 완료"
    assert t.admin("GET", "/desk-visits/" + t.site)["current"] == 0
    ref = stats["items"][0]["id"]
    t.admin("POST", f"/desk-visits/{t.site}/{ref}/leave", {}, 409)


def test_member_separation_and_grant_is_single_use(trial):
    t = trial
    member = Browser(t).active()
    d = station(t)
    settings(t, member_visits=True)
    desk = Desk(d, member)
    desk.go("회원 입장")
    result = desk.go("입장하기")
    assert result["finished"] and not result["ticket"]
    d.post("desk", desk.args(), 403)
    assert "퇴장하기" not in [a["label"] for a in Desk(d).page["actions"]]
    another = Desk(d, member)
    assert another.go("퇴장하기")["title"] == "퇴장 완료"
    assert t.admin("GET", "/visits")["total"] == 0
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": False})
    d.post("desk", Desk.args(another), 403)


def test_event_walkup_and_waiting_do_not_double_count(trial):
    t = trial
    e = open_queue(t, group=True)
    settings(t, groups=True, event_attendance=True)
    d = station(t)
    desk = Desk(d)
    desk.go("행사 신청")
    desk.go(e["name"] + " · 인원 접수")
    assert d.post("desk", desk.args("참석 인원 등록", count="2"))["action"] == "rejected"
    desk.go("참석 인원 등록", count="1")
    assert t.admin("GET", "/desk-visits/" + t.site)["participants"] == 1
    assert t.admin("GET", "/desk-visits/" + t.site)["current"] == 0
    desk.go()
    desk.go("행사 신청")
    form = desk.go(e["name"])
    assert "f_private" not in str(form)
    assert d.post("desk", desk.args("대기 신청", **CONTACT, f_age="초등"))["action"] == "rejected"
    result = desk.go("대기 신청", **CONTACT, f_age="초등", wait="확인")
    assert "대기 1번" in result["detail"] and result["ticket"]
    assert totals(t)["행사 참석자"] == 1 and "현장 입장 인원" not in totals(t)
    assert "대기 1번" in desk.lookup(result["ticket"])["detail"]
    desk.go("신청 취소")
    assert desk.go("신청 취소 확정")["title"] == "취소 완료"


def test_onsite_item_with_conditions_and_private_receipt(trial):
    t = trial
    other = resource(t, "item", 2, "스탠드")
    ref = resource(t, "item", 2, "마이크")
    rental_settings(t, other, policy(self_service=True, conditions={"self_finish": True}))
    rental_settings(
        t,
        ref,
        policy(
            self_service=True,
            linked_ids=[other],
            link_required=True,
            conditions={
                "agreement": "파손 시 알려주세요.",
                "self_finish": True,
                "cost": {"amount": 500},
            },
        ),
    )
    d = station(t)
    desk = Desk(d)
    desk.go("물품 대여")
    desk.go("마이크")
    form = desk.go("신청서 작성", quantity="1", linked="1. 스탠드")
    assert "500원" in form["detail"]
    assert d.post("desk", desk.args("신청하기", **CONTACT))["action"] == "rejected"
    result = desk.go("신청하기", agreement="확인", **CONTACT)
    assert result["title"] == "이용 중" and "스탠드" in result["detail"]
    status = desk.lookup(result["ticket"])
    assert CONTACT["name"] not in str(status) and CONTACT["phone"] not in str(status)
    desk.go("물품 반납")
    assert desk.go("이용 종료 확정")["title"] == "반납 완료"
    assert all(r["in_use"] == 0 for r in t.admin("GET", "/resources"))


def test_walk_in_exact_minutes_and_scheduled_capacity(trial, monkeypatch):
    t = trial
    moment = BASE + 9 * HOUR + 75
    for mod in (applications, booking_rules, desk_applications, resource_preview):
        monkeypatch.setattr(mod, "epoch", lambda: moment)
    ref = resource(t)
    configure(t, rules(walk_in=True), ref, code=422)
    configure(t, rules(walk_in=True, notice=0, conditions={"self_finish": True}), ref)
    d = station(t)
    desk = Desk(d)
    scenario_settings = rules(walk_in=True, notice=0, conditions={"self_finish": True})
    preview = scenario(t, ref, scenario_settings, source="kiosk", starts=0, ends=1800, walk_in=True)
    assert preview["allowed"] and preview["result"]["state"] == "in_use"
    assert t.admin("GET", "/applications")["total"] == 0
    desk.go("장소 대관")
    desk.go("연습실")
    desk.go("지금 바로 이용", quantity="3", minutes="30")
    result = desk.go("신청하기", **CONTACT)
    assert result["title"] == "이용 중"
    row = t.admin("GET", "/applications")["items"][0]
    assert row["starts"] == moment and row["ends"] == moment + 1800
    preview = scenario(t, ref, scenario_settings, source="kiosk", starts=0, ends=1800, walk_in=True)
    assert not preview["allowed"] and preview["alternative"]["starts"] == BASE + 10 * HOUR
    desk.go()
    desk.go("장소 대관")
    desk.go("연습실")
    slots = desk.go("가능 시간 찾기", quantity="3", minutes="30")
    assert slots["actions"][0]["label"] == "10:00 ~ 10:30"
    desk.go("10:00 ~ 10:30")
    assert desk.go("신청하기", **CONTACT)["title"] == "신청 확정"


def test_member_event_attendance_is_not_regular_attendance(trial):
    t = trial
    member = Browser(t).active()
    settings(t, event_attendance=True)
    e = open_queue(t)
    d = station(t)
    desk = Desk(d, member)
    desk.go("행사 신청")
    form = desk.go(e["name"])
    name = next(f["initial"] for f in form["fields"] if f["key"] == "name")
    result = desk.go("신청하기", **{**CONTACT, "name": name, "f_age": "고등"})
    assert not result["ticket"]
    desk = Desk(d, member)
    desk.go("내 신청 내역")
    desk.go(e["name"])
    desk.go("행사 참석 확인")
    desk.go("행사 참석 확정")
    assert totals(t)["행사 참석자"] == 1
    assert t.admin("GET", "/visits")["total"] == 0
