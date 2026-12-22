"""Synthetic answers only. No applicant details are printed in the browser or API logs."""

import secrets
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

from facepass import applications
from facepass.db import bind
from facepass.manage import create_admin
from facepass.security import epoch
from tests.support import ADMIN
from tests.test_applications import action, application, apply, portal, resource
from tests.test_local_attendance import paired

AGES = ["7세 이하", "초등", "중등", "고등", "20~24", "25세 이상"]
QUESTIONS = [
    {"key": "f_age", "kind": "select", "label": "연령", "required": True, "options": AGES},
    {"key": "f_gender", "kind": "select", "label": "성별", "options": ["남", "여"]},
    {"key": "f_area", "kind": "text", "label": "거주지"},
    {"key": "f_private", "kind": "long", "label": "미사용", "required": True, "visible": False},
]
ANSWERS = {"f_age": "고등", "f_gender": "여", "f_area": "예시구 가상동"}


def event(t, units=12, site=None):
    start = epoch() - 1200
    data = {
        "site_id": site or t.site,
        "starts": start,
        "ends": start + 7200,
        "units": units,
        "name": "로봇 만들기",
        "location": "창작실",
        "photo": "robot-workshop",
        "fields": QUESTIONS,
        "revision": 0,
    }
    created = t.admin("POST", "/events", data, 201)
    return {**data, **created}


def signup(t, **overrides):
    return {
        "name": "시험 등록",
        "employee_no": "F0001",
        "site_id": t.site,
        "permission": t.permission,
        **overrides,
    }


def enrollment(t, e, **answers):
    body = application(t, starts=e["starts"], ends=e["ends"])
    body.pop("site_id")
    body["contact"] = {"name": "예시 신청자", "phone": "01000000000"}
    return {
        **body,
        "event_id": e["id"],
        "form": {"revision": e["revision"], "answers": {**ANSWERS, **answers}},
    }


def test_dynamic_configuration_and_site_scoping(trial):
    t = trial
    path = "/forms/" + t.site + "/signup"
    assert t.admin("GET", path) == {"revision": 0, "fields": []}
    form = {"revision": 0, "fields": QUESTIONS}
    for fields in [
        [QUESTIONS[0], QUESTIONS[0]],
        [{**QUESTIONS[0], "options": ["초등", "초등"]}],
        [{**QUESTIONS[1], "key": "__proto__"}],
        [{**QUESTIONS[0], "options": []}],
    ]:
        t.admin("PUT", path, {**form, "fields": fields}, 422)
    current = t.admin("PUT", path, form)
    assert current["revision"] == 1 and len(current["fields"]) == 4
    t.admin("PUT", path, form, 409)
    t.admin("POST", "/people", signup(t), 409)
    for invalid in [
        {},
        {"f_age": "대학"},
        {**ANSWERS, "f_private": "시도"},
        {**ANSWERS, "f_other": "기타"},
    ]:
        t.admin("POST", "/people", signup(t, form={"revision": 1, "answers": invalid}), 422)
    person = t.admin("POST", "/people", signup(t, form={"revision": 1, "answers": ANSWERS}), 201)[
        "id"
    ]
    t.admin("PUT", path, {"revision": 1, "fields": []})
    view = f"/people/{person}/sites/{t.site}/answers"
    answers = t.admin("POST", view)
    assert [a["label"] for a in answers] == ["연령", "성별", "거주지"]
    assert [a["value"] for a in answers] == list(ANSWERS.values())
    other = t.admin("POST", "/sites", {"name": "다른 지점"}, 201)["id"]
    password = secrets.token_urlsafe(20)
    create_admin(t.slug, "manager", password, "manager", UUID(other))
    t.login("manager", password)
    t.admin("GET", path, status=403)
    t.admin("POST", view, status=403)
    t.login()
    with t.http.app.state.pool.connection() as db:
        bind(db, UUID(t.org), UUID(t.site))
        row = db.execute(
            "SELECT answer_box FROM signup_answers WHERE user_id=%s", (person,)
        ).fetchone()
        assert ANSWERS["f_area"].encode() not in row["answer_box"]
        bind(db, UUID(t.org), UUID(other))
        assert not db.execute("SELECT 1 FROM signup_answers WHERE user_id=%s", (person,)).fetchone()
    t.admin("DELETE", f"/people/{person}/sites/{t.site}", status=204)
    assert t.admin("POST", view) == []


def test_form_validation_new_assets_contact_and_expiry(trial, monkeypatch):
    t = trial
    key = portal(t)
    for kind in ("room", "item"):
        fields = [
            {"key": "f_date", "kind": "date", "label": "날짜"},
            {"key": "f_count", "kind": "number", "label": "수치"},
            {"key": "f_ok", "kind": "check", "label": "안내 확인", "required": True},
            {"key": "f_text", "kind": "long", "label": "요청 사항"},
        ]
        t.admin("PUT", "/forms/" + t.site + "/" + kind, {"revision": 0, "fields": fields})
        row = application(t, kind, resource(t, kind))
        row["contact"].pop("affiliation")
        row.pop("site_id")
        row["key"] = key
        apply(t, "submit", row, 409)
        valid = {
            "f_date": "2028-02-29",
            "f_count": "10.5",
            "f_ok": "확인",
            "f_text": "테스트\n추가 요청",
        }
        for invalid in [
            {"f_date": "2027-02-29"},
            {"f_count": "1,2"},
            {"f_ok": ""},
            {"f_ok": "아니요"},
            {"f_text": "a" * 501},
        ]:
            apply(
                t, "submit", {**row, "form": {"revision": 1, "answers": {**valid, **invalid}}}, 422
            )
        result = apply(t, "submit", {**row, "form": {"revision": 1, "answers": valid}}, 201)
        assert result["state"] == "pending" and "answers" not in result
        path = f"/applications/{t.site}/{result['id']}/contact"
        assert len(t.admin("POST", path)["answers"]) == 4
    monkeypatch.setattr(applications, "epoch", lambda: row["ends"] + applications.KEEP)
    t.admin("POST", path, status=404)


def test_event_collects_responses_without_approval(trial):
    t = trial
    key = portal(t)
    e = event(t)
    view = f"/events/{t.site}/{e['id']}/results"
    cat = apply(t, "catalog", {"key": key})
    assert len(cat["events"]) == 1 and len(cat["events"][0]["fields"]) == 3
    assert "미사용" not in str(cat)
    data = {"key": key, **enrollment(t, e)}
    apply(t, "submit", {**data, "starts": e["starts"] + 60}, 409)
    row = apply(t, "submit", data, 201)
    assert row == apply(t, "submit", data, 201)
    assert row["state"] == "approved" and row["event_name"] == e["name"] and "form" not in row
    assert "contact" not in row and "name" not in row
    path = f"/applications/{t.site}/{row['id']}/contact"
    assert len(t.admin("POST", path)["answers"]) == 3
    for op in ["approve", "start", "finish"]:
        action(t, row["id"], op, 409)
    completed = action(t, row["id"], "attend")
    assert completed["state"] == "completed" and completed["started_at"] == completed["finished_at"]
    assert t.admin("GET", f"/applications?event_id={e['id']}")["total"] == 1
    assert t.admin("GET", "/events?site_id=" + t.site)[0]["attended"] == 1
    results = t.admin("POST", view)
    assert results[0]["choices"]["고등"] == 1 and results[1]["choices"]["여"] == 1
    assert ANSWERS["f_area"] not in str(results) and "미사용" not in str(results)
    change = dict(e)
    path = "/events/" + change.pop("id")
    t.admin("PUT", path, {**change, "name": "다른 행사"}, 409)
    rev = t.admin("PUT", path, {**change, "fields": []})
    assert rev["revision"] == 2
    apply(t, "submit", {**data, "nonce": secrets.token_hex(32)}, 409)
    assert t.admin("POST", view) == results
    t.admin("PUT", path, {**change, "enabled": False, "revision": 2})
    assert apply(t, "catalog", {"key": key})["events"] == []


def test_event_last_seat_and_cancel_release(trial):
    t = trial
    key = portal(t)
    e = event(t, 1)
    rows = [{"key": key, **enrollment(t, e)} for _ in range(2)]

    def post(body):
        return t.http.post("/v1/apply/submit", json=body).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(pool.map(post, rows))
    assert sorted(codes) == [201, 409]
    one = rows[codes.index(201)]
    row = apply(t, "cancel", {"key": key, "nonce": one["nonce"]})
    assert row["state"] == "canceled"
    t.admin("POST", f"/applications/{t.site}/{row['id']}/contact", status=404)
    assert post(rows[codes.index(409)]) == 201
    d = paired(t)
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    assert d.post("apply", {"kind": "visitor"})["events"][0]["registered"] == 1
    assert (
        d.post("apply", {"kind": "visitor", "submission": enrollment(t, e)})["action"] == "rejected"
    )
    other = event(t)
    result = d.post("apply", {"kind": "visitor", "submission": enrollment(t, other)})
    assert result["action"] == "submitted" and result["receipt"]["state"] == "approved"
    assert ANSWERS["f_area"] not in str(result)
    assert ANSWERS["f_area"] not in t.http.get(ADMIN + "/audit").text


def test_event_admin_authorization_and_visibility(trial):
    t = trial
    key = portal(t)
    other = t.admin("POST", "/sites", {"name": "다른 기관"}, 201)["id"]
    e = event(t, site=other)
    assert apply(t, "catalog", {"key": key})["events"] == []
    apply(t, "submit", {"key": key, **enrollment(t, e)}, 404)
    password = secrets.token_urlsafe(20)
    create_admin(t.slug, "limited", password, "manager", UUID(t.site))
    t.login("limited", password)
    t.admin("GET", "/events?site_id=" + other, status=403)
    view = f"/events/{other}/{e['id']}/results"
    t.admin("POST", view, status=403)
    create_admin(t.slug, "auditor", password, "auditor", UUID(other))
    t.login("auditor", password)
    t.admin("POST", view, status=403)


def test_collection_rules_apply_to_all_channels_and_protect_previous_answers(trial):
    t = trial
    key = portal(t)
    room = resource(t, "room")
    path = "/forms/" + t.site + "/room"
    body = {
        "revision": 0,
        "name_rule": "hidden",
        "phone_rule": "optional",
        "instructions": "연습실 사용 안내\n신청 후 승인 여부를 확인하세요.",
        "fields": [
            {
                "key": "f_contact",
                "kind": "email",
                "label": "회신 이메일",
                "required": True,
                "hint": "일정을 안내할 메일 주소를 입력하세요.",
            }
        ],
    }
    for invalid in [
        {"name_rule": "disabled"},
        {"instructions": "a" * 401},
        {"fields": [{**body["fields"][0], "hint": "a" * 121}]},
    ]:
        t.admin("PUT", path, {**body, **invalid}, 422)
    t.admin("PUT", "/forms/" + t.site + "/signup", body, 422)
    current = t.admin("PUT", path, body)
    assert current["revision"] == 1 and current["phone_rule"] == "optional"
    cat = apply(t, "catalog", {"key": key})
    assert cat["forms"]["room"] == current
    d = paired(t)
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    assert d.post("apply", {"kind": "room"})["form"] == current
    payload = application(t, "room", room)
    payload.pop("site_id")
    payload.update(
        key=key, contact={}, form={"revision": 1, "answers": {"f_contact": "test@example.org"}}
    )
    for invalid in [
        {"contact": {"name": "미수집"}},
        {"form": {"revision": 1, "answers": {"f_contact": "invalid"}}},
    ]:
        apply(t, "submit", {**payload, **invalid}, 422)
    row = apply(t, "submit", payload, 201)
    t.admin(
        "PUT", path, {"revision": 1, "fields": [], "name_rule": "required", "phone_rule": "hidden"}
    )
    apply(t, "submit", {**payload, "nonce": secrets.token_hex(32)}, 409)
    assert apply(t, "submit", payload, 201) == row
    contact = t.admin("POST", f"/applications/{t.site}/{row['id']}/contact")
    assert "name" not in contact and "phone" not in contact
    assert contact["answers"][0]["value"] == "test@example.org"
    assert t.admin("GET", "/applications")["items"][0]["name"] == ""
    second = {**payload, "nonce": secrets.token_hex(32), "form": {"revision": 2, "answers": {}}}
    apply(t, "submit", second, 422)
    apply(t, "submit", {**second, "contact": {"name": "예시", "phone": "01000000000"}}, 422)
    apply(t, "submit", {**second, "contact": {"name": "예시"}}, 201)


def test_event_has_its_own_contact_rules_and_signup_phone_format(trial):
    t = trial
    key = portal(t)
    first = event(t)
    second = event(t)
    change = first.copy()
    ref = change.pop("id")
    updated = t.admin(
        "PUT", "/events/" + ref, {**change, "name_rule": "optional", "phone_rule": "hidden"}
    )
    first.update(updated)
    apply(t, "submit", {"key": key, **enrollment(t, first)}, 422)
    apply(t, "submit", {"key": key, **enrollment(t, second), "contact": {}}, 422)
    apply(t, "submit", {"key": key, **enrollment(t, first), "contact": {}}, 201)
    phone = {"key": "f_phone", "label": "연락처", "kind": "phone", "required": True}
    t.admin("PUT", "/forms/" + t.site + "/signup", {"revision": 0, "fields": [phone]})
    for value in ["", "1234", "010-ABCD-1234"]:
        t.admin(
            "POST", "/people", signup(t, form={"revision": 1, "answers": {"f_phone": value}}), 422
        )
    user = t.admin(
        "POST",
        "/people",
        signup(t, form={"revision": 1, "answers": {"f_phone": "010-0000-0000"}}),
        201,
    )["id"]
    assert t.admin("POST", f"/people/{user}/sites/{t.site}/answers")[0]["value"] == "01000000000"


def test_operator_registration_uses_current_visible_fields(trial):
    from tests.test_visits import make_service, mint

    t = make_service(trial)
    path = "/forms/" + t.site + "/signup"
    code = mint(t)
    d = t.device
    t.admin("PUT", path, {"revision": 0, "fields": QUESTIONS, "instructions": "접수 안내"})
    body = {"name": "시험 사용자", "affiliation": "키오스크양식"}
    unlocked = d.post("operator", {"key": code})
    assert unlocked["form"]["instructions"] == "접수 안내"
    assert [q["key"] for q in unlocked["form"]["fields"]] == list(ANSWERS)
    form = {"revision": unlocked["form"]["revision"], "answers": ANSWERS}
    t.admin("PUT", path, {"revision": 1, "fields": QUESTIONS})
    submitted = {**body, "form": form, "grant": unlocked["grant"]}
    assert d.post("register", submitted)["action"] == "rejected"
    form["revision"] = 2
    assert d.post("register", submitted)["action"] == "rejected"
    for answers in [{}, {**ANSWERS, "f_private": "숨김"}, {"f_age": "미분류"}]:
        invalid = {**body, "form": {"revision": 2, "answers": answers}}
        invalid["grant"] = d.post("operator", {"key": code})["grant"]
        assert d.post("register", invalid)["action"] == "rejected"
    assert t.admin("GET", "/people?q=키오스크양식")["total"] == 0
    submitted["grant"] = d.post("operator", {"key": code})["grant"]
    assert d.post("register", submitted)["action"] == "registered"
    person = t.admin("GET", "/people?q=키오스크양식")["items"][0]["id"]
    saved = t.admin("POST", f"/people/{person}/sites/{t.site}/answers")
    assert [q["value"] for q in saved] == list(ANSWERS.values())
