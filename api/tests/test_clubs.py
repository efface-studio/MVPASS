"""Site isolation, delegated permissions, membership, and independent attendance."""

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from facepass import club_attendance
from tests.support import SYNC, Trial
from tests.test_desk import Desk, station
from tests.test_platform_console import BASE, change, staff
from tests.test_web_members import Browser

BASE_FIELDS = dict(
    name="리듬 밴드",
    field="음악",
    summary="함께 합주해요",
    meeting_info="토요일 오후",
    description="초보자도 함께 합주할 수 있습니다.",
    active=True,
    recruiting=True,
)
REASON = dict(consent="club-join-v1", motivation="친구들과 함께 악기를 연주하고 싶습니다.")


def club(t, name="리듬 밴드"):
    root = "/clubs/" + t.site
    ref = t.admin("POST", root, {**BASE_FIELDS, "name": name}, 201)["id"]
    return root + "/" + ref, "clubs/" + ref


def admit(t, b, admin, member):
    ref = b.send("POST", member + "/join", REASON, 201)["id"]
    url = admin + "/manage/applications/" + ref
    t.admin("POST", url, {"decision": "approved"}, 204)
    return url


def test_directory_filters_by_club_name_activity_and_own_membership(trial):
    b = Browser(trial).active()
    a, c = club(trial)
    club(trial, "노래 모임")
    assert len(b.send("GET", "clubs?group=recruiting&search=음악")) == 2
    assert not b.send("GET", "clubs?group=joined")
    assert not b.send("GET", "clubs?search=%25")
    assert b.send("GET", "clubs?search=노래")[0]["name"] == "노래 모임"
    b.send("GET", "clubs?group=other", expect=422)
    b.send("GET", "clubs?search=" + "a" * 81, expect=422)
    admit(trial, b, a, c)
    assert [row["name"] for row in b.send("GET", "clubs?group=joined")] == ["리듬 밴드"]


def test_site_and_member_lifecycle(trial):
    t = trial
    b = Browser(t).active()
    a, c = club(t)
    private = a + "/manage"
    assert not b.send("GET", "clubs")[0]["role"]
    assert "members" not in b.send("GET", c)
    b.send("GET", c + "/manage", expect=403)
    b.send("POST", c + "/join", {"motivation": "없음"}, 422)
    rid = b.send("POST", c + "/join", REASON, 201)["id"]
    b.send("POST", c + "/join", REASON, 409)
    assert t.admin("GET", "/menu-counts")["clubs"] == 1
    b.send("DELETE", c + "/applications/" + rid, expect=204)
    assert t.admin("GET", "/menu-counts")["clubs"] == 0
    rid = b.send("POST", c + "/join", REASON, 201)["id"]
    t.admin(
        "POST",
        private + "/applications/" + rid,
        {"decision": "rejected", "reason": "다음 모집"},
        204,
    )
    assert any(x["reason"] == "다음 모집" for x in b.send("GET", c)["applications"])
    assert t.admin("GET", "/menu-counts")["clubs"] == 0
    review = admit(t, b, a, c)
    t.admin("POST", review, {"decision": "approved"}, 409)
    b.send("POST", c + "/join", REASON, 409)
    t.admin("PUT", private + "/roster/" + b.person + "/leader", status=204)
    post = dict(kind="notice", title="일정 안내", body="발표 연습")
    ref = t.admin("POST", private + "/posts", post, 201)["id"]
    view = b.send("GET", c)
    assert view["role"] == "leader" and view["members"][0]["name"] != b.profile["name"]
    assert "user_id" not in view["members"][0] and view["posts"][0]["id"] == ref
    t.admin("PUT", private + "/posts/" + ref + "?revision=1", {**post, "kind": "schedule"}, 204)
    t.admin("DELETE", private + "/posts/" + ref + "?revision=2", status=204)
    b.send("DELETE", c + "/membership", expect=204)
    assert "posts" not in b.send("GET", c)
    t.admin("PUT", a + "?revision=1", {**BASE_FIELDS, "recruiting": False}, 204)
    b.send("POST", c + "/join", REASON, 409)
    t.admin("PUT", a + "?revision=1", BASE_FIELDS, 409)
    t.admin("PUT", a + "?revision=2", {**BASE_FIELDS, "active": False}, 204)
    assert not b.send("GET", "clubs")
    b.send("GET", c, expect=404)


def test_delegates_and_site_scope(trial):
    t = trial
    b = Browser(t).active()
    a, c = club(t)
    _, other = club(t, "사진반")
    second = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    t.admin("GET", a.replace(t.site, second) + "/manage", status=404)
    other_id = t.admin("POST", "/clubs/" + second, BASE_FIELDS, 201)["id"]
    b.send("GET", "clubs/" + other_id, expect=404)
    t.admin(
        "POST", "/clubs/" + second + "/" + other_id + "/managers", {"login": b.auth["login"]}, 404
    )
    t.admin("POST", a + "/managers", {"login": b.auth["login"]}, 201)
    assert b.send("GET", c)["manages"]
    b.send("GET", other + "/manage", expect=403)
    sid = b.send("POST", c + "/join", REASON, 201)["id"]
    b.send("POST", c + "/manage/applications/" + sid, {"decision": "approved"}, 409)
    assert "managers" not in b.send("GET", c + "/manage")
    b.send("POST", c + "/manage/posts", {"kind": "notice", "title": "공지", "body": "안내"}, 201)
    b.send(
        "PUT",
        c + "/intro?revision=1",
        {k: BASE_FIELDS[k] for k in ("summary", "description", "meeting_info", "recruiting")},
        204,
    )
    t.admin("DELETE", a + "/managers/" + b.person, status=204)
    b.send("GET", c + "/manage", expect=403)
    other_t = Trial(t.http, t.cfg, t.authority)
    other_t.admin("GET", a + "/manage", status=404)
    other_t.admin("GET", a.replace(t.site, other_t.site) + "/manage", status=404)


def test_club_concurrent_applications(trial):
    t = trial
    b = Browser(t).active()
    a, c = club(t)

    def submit(_):
        return t.http.post("/v1/member/" + c + "/join", json=REASON, headers=b.headers).status_code

    with ThreadPoolExecutor(max_workers=4) as pool:
        assert sorted(pool.map(submit, range(4))) == [201, 409, 409, 409]
    assert len(t.admin("GET", a + "/manage")["applications"]) == 1


def test_frozen_roll_self_and_manual(trial, monkeypatch):
    t = trial
    b = Browser(t).active()
    a, c = club(t)
    admit(t, b, a, c)
    sessions = a + "/manage/sessions"
    uid = t.admin("POST", sessions, {"day": "2026-05-14", "title": "정기 합주"}, 201)["id"]
    path = sessions + "/" + uid
    check = c + "/sessions/" + uid + "/check"
    code = t.admin("PUT", path + "/code", {"opened": True})["code"]
    me = b.send("GET", c)
    assert me["attendance"][0]["closes_at"] and "code" not in me["attendance"][0]
    assert b.send("POST", check, {"code": code}) == {"status": "present"}
    assert b.send("POST", check, {"code": code}) == {"status": "present"}
    assert t.admin("GET", "/visits")["total"] == 0
    sheet = t.admin("GET", path)
    assert sheet["records"][0]["method"] == "self" and sheet["revision"] == 2
    mark = {"user_id": b.person, "status": "excused", "note": "담당자 확인"}
    t.admin("PUT", path, {"revision": 1, "marks": [mark]}, 409)
    t.admin("PUT", path, {"revision": 2, "marks": [mark, {**mark, "user_id": str(uuid4())}]}, 422)
    assert t.admin("GET", path)["records"][0]["status"] == "present"
    t.admin("PUT", path, {"revision": 2, "marks": [mark]}, 204)
    assert b.send("POST", check, {"code": code}) == {"status": "excused"}
    assert "note" not in b.send("GET", c)["attendance"][0]
    assert t.admin("GET", a + "/manage")["stats"][0]["excused"] == 1
    t.admin("PUT", path + "/code", {"opened": False})
    b.send("POST", check, {"code": code}, 422)
    issued = t.admin("PUT", path + "/code", {"opened": True})
    wrong = f"{(int(issued['code']) + 1) % 10000:04d}"
    for _ in range(4):
        b.send("POST", check, {"code": wrong}, 422)
    b.send("POST", check, {"code": issued["code"]}, 429)
    monkeypatch.setattr(club_attendance, "epoch", lambda: issued["closes_at"] + 1)
    b.send("POST", check, {"code": issued["code"]}, 422)
    second = Browser(t, "second").active()
    admit(t, second, a, c)
    assert second.send("GET", c)["attendance"] == []
    assert len(t.admin("GET", path)["records"]) == 1
    t.admin("DELETE", path + "?revision=3", status=204)


def test_club_kiosk_and_feature_gates(trial):
    t = trial
    b = Browser(t).active()
    d = station(t)
    assert d.post("sync", SYNC)["services"]["clubs"]
    a, c = club(t)
    assert "동아리" not in [x["label"] for x in Desk(d).page["actions"]]
    desk = Desk(d, b)
    assert desk.page["stage"] == "intake"
    assert all(a["graphic"] for a in desk.page["actions"])
    listing = desk.go("동아리")
    assert listing["stage"] == "clubs"
    row = listing["actions"][0]
    assert row["graphic"] == "clubs" and row["photo"] == "club-music"
    assert row["location"] == BASE_FIELDS["meeting_info"]
    assert row["summary"] == BASE_FIELDS["summary"] and row["availability"] == "모집 중"
    assert "description" not in row and "member_count" not in row
    assert desk.go(BASE_FIELDS["name"])["photo"] == row["photo"]
    desk.go("가입 신청")
    result = desk.go("신청하기", motivation=REASON["motivation"], consent="확인")
    assert result["finished"]
    rid = t.admin("GET", a + "/manage")["applications"][0]["id"]
    t.admin("POST", a + "/manage/applications/" + rid, {"decision": "approved"}, 204)
    sessions = a + "/manage/sessions"
    uid = t.admin("POST", sessions, {"day": "2026-05-13", "title": "합주 연습"}, 201)["id"]
    code = t.admin("PUT", sessions + "/" + uid + "/code", {"opened": True})["code"]
    desk = Desk(d, b)
    desk.go("동아리")
    desk.go(BASE_FIELDS["name"])
    desk.go("합주 연습")
    wrong = f"{(int(code) + 1) % 10000:04d}"
    assert not desk.go("출석 확인", code=wrong)["finished"]
    assert desk.go("출석 확인", code=code)["finished"]
    assert b.send("GET", c)["attendance"][0]["status"] == "present"
    h = staff(t)
    url = BASE + "/organizations/" + t.org
    org = t.http.get(url, headers=h).json()["organization"]
    data = change(org, features=[k for k in org["features"] if k != "clubs"])
    assert t.http.put(url, json=data, headers=h).status_code == 200
    assert not d.post("sync", SYNC)["services"]["clubs"]
    t.login()
    t.admin("GET", a + "/manage", status=403)
    b.login()
    b.send("GET", c, expect=403)


def test_clubs_without_room_event_or_item(trial):
    t = trial
    b = Browser(t).active()
    d = station(t)
    club(t)
    h = staff(t)
    url = BASE + "/organizations/" + t.org
    org = t.http.get(url, headers=h).json()["organization"]
    flags = ["people", "member", "kiosk", "kiosk_login", "onsite", "clubs"]
    assert t.http.put(url, json=change(org, features=flags), headers=h).status_code == 200
    services = d.post("sync", SYNC)["services"]
    assert services["clubs"] and not services["kinds"] and not services["qr"]
    desk = Desk(d, b)
    assert [item["label"] for item in desk.page["actions"]] == ["동아리"]
    assert desk.go("동아리")["actions"][0]["label"] == BASE_FIELDS["name"]
    t.login()
    assert t.admin("GET", "/menu-counts")["applications"] == 0
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": False})
    assert not d.post("sync", SYNC)["services"]["clubs"]
    b.login()
    assert b.send("GET", "clubs")[0]["name"] == BASE_FIELDS["name"]
