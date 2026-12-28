"""Verify scoped filters and spreadsheet projections against the same records."""

import os
import secrets
from datetime import datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest

from facepass.manage import create_admin
from tests.support import ADMIN
from tests.test_operator_workspace import enter, path
from tests.test_platform_console import BASE, staff
from tests.test_sheets import opened


def test_filtered_history_includes_older_records(trial):
    t = trial
    ref = next(
        r
        for r in t.admin("GET", "/audit")
        if r["target_id"] == t.person and r["action"] == "person.created"
    )
    for i in range(52):
        t.create_person("VISIT" + str(i))
    assert not any(r["id"] == ref["id"] for r in t.admin("GET", "/audit"))
    day = datetime.fromisoformat(ref["created_at"]).astimezone(ZoneInfo("Asia/Seoul")).date()
    uri = f"/audit?limit=2&action=person.created&start={day}&end={day}&by=target&q={t.person}"
    page = t.admin("GET", uri)
    assert page["total"] == 1 and page["items"][0]["id"] == ref["id"]
    assert page["items"][0]["actor_name"] == "owner"
    assert page["actions"]["person.created"] == "사용자 등록"
    assert not t.admin("GET", uri.replace("target", "actor"))["items"]
    assert not t.admin("GET", f"/audit?limit=2&end={day - timedelta(days=1)}")["items"]
    t.admin("GET", "/audit?start=2026-02-01&end=2026-01-02", status=422)
    t.admin("GET", "/audit?by=password", status=422)
    assert t.admin("GET", "/audit?q=사용자 등록&limit=3")["total"] == 53
    assert t.admin("GET", "/audit?q=owner&by=actor&limit=3")["total"] >= 53
    labels, n = opened(t.http.get(ADMIN + uri + "&offset=50&excel=true"))
    assert n == 1 and ref["id"] in labels and "사용자 등록" in labels
    assert (
        opened(t.http.get(ADMIN + "/audit?action=person.created&limit=3&offset=1&excel=1"))[1] == 53
    )
    other = t.admin("POST", "/sites", {"name": "다른 사업장"}, 201)["id"]
    pw = secrets.token_urlsafe(24)
    create_admin(t.slug, "auditor", pw, "auditor", UUID(other))
    t.login("auditor", pw)
    assert t.admin("GET", uri)["total"] == 0
    assert "person.created" not in t.admin("GET", "/audit?limit=5")["actions"]
    t.admin("GET", uri + "&site_id=" + t.site, status=403)
    t.admin("GET", "/audit?excel=1", status=403)


@pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 설정 필요")
def test_operator_and_audit_record_match(trial):
    t = trial
    headers = enter(t, staff(t))
    t.http.put(
        path(t.org) + "/people/" + t.person,
        json={"employee_no": "TEST01", "name": "대상최종"},
        headers=headers,
    ).raise_for_status()
    ref = t.admin("GET", "/audit?limit=1&action=person.updated")["items"][0]
    assert ref["platform_actor"] and ref["actor_name"] == "서비스 운영자"
    for key, value in [("target", t.person), ("record", ref["id"]), ("any", "사용자 수정")]:
        uri = BASE + f"/changes?category=workspace&org_id={t.org}&by={key}&q={value}"
        page = t.http.get(uri).json()
        assert page["total"] == 1 and page["items"][0]["workspace_title"] == "사용자 수정"
        labels, n = opened(t.http.get(uri + "&excel=true"))
        assert n == 1 and "대상최종" not in labels and ref["id"] in labels
        assert "사용자 수정" in labels
    assert not t.http.get(BASE + f"/changes?org_id={t.org}&q=대상최종").json()["items"]


def test_people_initials_priority_and_visibility(trial):
    t = trial
    other = t.admin("POST", "/sites", {"name": "연습실"}, 201)["id"]
    t.admin(
        "PUT",
        "/people/" + t.person,
        {"employee_no": "TEST01", "name": "김지수", "affiliation": "청소년팀"},
    )
    t.admin(
        "POST",
        "/people",
        {"employee_no": "ZZ", "name": "김지수연", "site_id": other, "permission": t.permission},
        201,
    )
    t.admin(
        "POST",
        "/people",
        {"employee_no": "ZZ2", "name": "가김지수", "site_id": other, "permission": t.permission},
        201,
    )
    t.admin(
        "POST",
        "/people",
        {
            "employee_no": "ZZ3",
            "name": "민혁",
            "affiliation": "김지수",
            "site_id": other,
            "permission": t.permission,
        },
        201,
    )
    for endpoint, field in [("/people", "items"), ("/search", "people")]:
        assert t.admin("GET", endpoint + "?q=김지수")[field][0]["id"] == t.person
        assert t.admin("GET", endpoint + "?q=TEST01")[field][0]["id"] == t.person
        for consonants in ["ㄱㅈㅅ", "ᄀᄌᄉ", "ㄱ ㅈ ㅅ"]:
            assert len(t.admin("GET", endpoint + "?q=" + consonants)[field]) == 3
        assert not t.admin("GET", endpoint + "?q=ㄱ")[field]
        assert not t.admin("GET", endpoint + "?q=ㄱ.*ㅅ")[field]
        assert len(t.admin("GET", endpoint + "?q=ㄱㅈㅅ&site_id=" + t.site)[field]) == 1
    assert opened(t.http.get(ADMIN + "/people?q=ㄱㅈㅅ&excel=true"))[1] == 3
    t.admin("PUT", f"/people/{t.person}/sites/{other}", t.permission, 204)
    pw = secrets.token_urlsafe(24)
    create_admin(t.slug, "manage", pw, "manager", UUID(t.site))
    t.login("manage", pw)
    search = t.admin("GET", "/search?q=ㄱㅈㅅ&locations=1")
    assert len(search["people"]) == 1 and search["people"][0]["locations"] == ["본사"]
    assert "연습실" not in str(search)
    t.admin("GET", "/search?q=ㄱㅈㅅ&locations=1&site_id=" + other, status=403)


def test_directory_matches_one_permission_and_never_leaks_face_sources(trial):
    from tests.support import SYNC, vector
    from tests.test_face_trial import set_sharing

    t = trial
    t.authorize()
    set_sharing(t, True)
    t.lease = t.device.post("sync", SYNC)
    version = t.profile["version"]
    other = t.admin("POST", "/sites", {"name": "연습실", "model_version": version}, 201)["id"]
    fields = {
        "device_id": t.device.id,
        "basis": "consent",
        "basis_ref": "test-record",
        "share_org": True,
    }
    ticket = t.admin("POST", f"/people/{t.person}/sites/{t.site}/ticket", fields)
    shots = [
        dict(vector=vector(i), live=0.99, yaw=yaw, span_ms=230)
        for i, yaw in enumerate([0, -20, 20])
    ]
    assert (
        t.device.post(
            "enroll",
            dict(
                ticket=ticket["ticket"], version=version, revision=t.lease["revision"], shots=shots
            ),
        )["action"]
        == "enrolled"
    )
    permission = {**t.permission, "ends": t.permission["ends"] + 86400 * 10}
    source = f"/people?site_id={t.site}"
    dest = f"/people?site_id={other}"
    assert t.admin("GET", dest + "&face=shared")["total"] == 0
    t.admin("PUT", f"/people/{t.person}/sites/{other}", permission, 204)
    assert t.admin("GET", source + "&face=registered&expiry=week")["total"] == 1
    assert t.admin("GET", dest + "&face=registered")["total"] == 0
    assert t.admin("GET", dest + "&face=none")["total"] == 0
    assert t.admin("GET", "/people?face=shared&expiry=week")["total"] == 0
    assert t.admin("GET", "/people?enabled=false")["total"] == 0
    assert t.admin("GET", dest + "&face=shared&enabled=true&expiry=days30")["total"] == 1
    assert opened(t.http.get(ADMIN + dest + "&face=shared&expiry=week&excel=true"))[1] == 0
    pw = secrets.token_urlsafe(24)
    create_admin(t.slug, "manage", pw, "manager", UUID(other))
    t.login("manage", pw)
    records = t.admin("GET", "/people?face=shared")
    assert records["total"] == 1 and records["items"][0]["permissions"][0]["shared_enrolled"]
    assert t.site not in str(records) and "본사" not in str(records)
    t.admin("GET", source + "&face=shared", status=403)
    set_sharing(t, False)
    assert not t.admin("GET", dest + "&face=shared")["total"]
    assert t.admin("GET", dest + "&face=none")["total"] == 1
    t.login()
    t.admin(
        "PUT",
        f"/people/{t.person}/sites/{other}",
        {**permission, "ends": permission["starts"] + 1},
        204,
    )
    assert t.admin("GET", dest + "&expiry=expired")["total"] == 1
    assert t.admin("GET", source + "&expiry=expired")["total"] == 0
    t.admin(
        "PUT", f"/people/{t.person}", {"employee_no": "TEST01", "name": "중지", "enabled": False}
    )
    assert t.admin("GET", dest + "&face=none&enabled=false&expiry=expired")["total"] == 1
    t.admin("GET", "/people?expiry=free", status=422)


def batch(t, rows):
    return {
        "site_id": t.site,
        "starts": t.permission["starts"],
        "ends": t.permission["ends"],
        "revision": 0,
        "source": "\ufeff사용자 번호,이름,소속\r\n" + rows,
    }


def test_import_preview_confirmation_and_retry(trial):
    t = trial
    data = batch(
        t,
        '0001,이이름,"행사, 기타"\nTEST01,덮어쓰기,금지\nabc,하나,\nabc,둘,\n,없음,\n#123,번호,\nbad,test\n',
    )
    api = "/people/import"
    result = t.admin("POST", api, data)
    assert result["valid"] == 1 and result["items"][0]["line"] == 2
    assert result["items"][0]["affiliation"] == "행사, 기타"
    assert all(row["error"] for row in result["items"][1:])
    assert t.admin("GET", "/people")["total"] == 1
    confirmed = {**data, "approval": result["approval"]}
    t.admin("POST", api, {**confirmed, "source": data["source"].replace("이이름", "다른이름")}, 409)
    t.admin("POST", api, {**confirmed, "ends": data["ends"] + 3600}, 409)
    assert t.admin("POST", api, confirmed) == {"created": 1}
    t.admin("POST", api, confirmed, 409)
    again = t.admin("POST", api, data)
    assert again["valid"] == 0 and not again["approval"]
    record = t.admin("GET", "/people?q=0001")["items"][0]
    p = record["permissions"][0]
    assert not p["enabled"] and p["service_only"] and not p["basis"] and not p["enrolled"]
    assert not p["local_enrolled"] and not p["shared_enrolled"]
    entries = t.admin("GET", "/audit?action=person.imported")
    assert entries["total"] == 1 and entries["items"][0]["target_id"] == record["id"]
    assert "이이름" not in str(entries)
    assert t.admin("GET", "/people")["total"] == 2
    assert opened(t.http.get(ADMIN + "/people?q=0001&excel=true"))[1] == 1


def test_import_requires_current_fields_and_owner(trial):
    from tests.test_forms import QUESTIONS

    t = trial
    api = "/people/import"
    for source in [
        "잘못된 형식",
        "사용자 번호,이름,소속\n",
        '사용자 번호,이름,소속\n1,"이름,\n',
        "사용자 번호,이름,소속\n1,\x00,",
    ]:
        t.admin("POST", api, {**batch(t, ""), "source": source}, 422)
    data = batch(t, "beta,이름,소속")
    prior = t.admin("POST", api, data)
    form = "/forms/" + t.site + "/signup"
    t.admin("PUT", form, {"revision": 0, "fields": [QUESTIONS[0]]})
    t.admin("POST", api, {**data, "approval": prior["approval"]}, 409)
    source = (
        "사용자 번호,이름,소속,필수 · 연령\nbeta,이름,소속,초등\nbeta2,이름,,대학\nbeta3,이름,,"
    )
    current = {**data, "revision": 1, "source": source}
    result = t.admin("POST", api, current)
    assert result["valid"] == 1 and "초등" not in str(result)
    assert t.admin("POST", api, {**current, "approval": result["approval"]})["created"] == 1
    t.admin(
        "PUT",
        form,
        {
            "revision": 1,
            "fields": [{"key": "f_consent", "label": "동의", "required": True, "kind": "check"}],
        },
    )
    t.admin("POST", api, {**current, "revision": 2}, 422)
    password = secrets.token_urlsafe(24)
    create_admin(t.slug, "manager", password, "manager", UUID(t.site))
    t.login("manager", password)
    t.admin("POST", api, current, 403)


def test_import_many_conflict_and_limit(trial):
    t = trial
    api = "/people/import"
    data = batch(t, "".join(f"P{n:04d},명단{n},연습실\n" for n in range(500)))
    t.admin("POST", api, {**data, "source": data["source"] + "001,초과,팀"}, 422)
    first = t.admin("POST", api, data)
    assert first["valid"] == 500
    t.create_person("P0050")
    t.admin("POST", api, {**data, "approval": first["approval"]}, 409)
    assert t.admin("GET", "/people?q=명단")["total"] == 0
    again = t.admin("POST", api, data)
    assert again["valid"] == 499
    assert t.admin("POST", api, {**data, "approval": again["approval"]})["created"] == 499
    assert t.admin("GET", "/people?q=명단&limit=8&offset=495")["total"] == 499
    assert opened(t.http.get(ADMIN + "/people?q=명단&excel=true"))[1] == 499


@pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 설정 필요")
def test_operator_import_review_is_bound_to_actor(trial):
    t = trial
    uri = path(t.org) + "/people/import"
    data = batch(t, "A1,해솔,테스트")
    approval = t.admin("POST", "/people/import", data)["approval"]
    headers = enter(t, staff(t))
    assert t.http.post(uri, json={**data, "approval": approval}, headers=headers).status_code == 409
    review = t.http.post(uri, json=data, headers=headers).json()
    assert t.http.post(
        uri, json={**data, "approval": review["approval"]}, headers=headers
    ).json() == {"created": 1}


@pytest.mark.parametrize(
    "day,first,after",
    [
        ("2028-02-29T23:59:59", "2028-02-01", "2028-03-01"),
        ("2026-12-31T23:59:59", "2026-12-01", "2027-01-01"),
        ("2027-01-01T00:00:00", "2027-01-01", "2027-02-01"),
    ],
)
def test_korean_month_boundaries(day, first, after):
    from facepass.directory import Directory

    def kst(value):
        return int(datetime.fromisoformat(value).replace(tzinfo=ZoneInfo("Asia/Seoul")).timestamp())

    assert Directory(q="", expiry="month").time_range(kst(day)) == (kst(first), kst(after))
