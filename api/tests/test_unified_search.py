"""Cross-domain results stay inside the active role, tenant, site and contract."""

import os
import secrets
import unicodedata
from uuid import UUID

import pytest

from facepass import unified_search
from facepass.manage import create_admin
from facepass.security import epoch
from tests.support import Trial
from tests.test_applications import application, resource, submit
from tests.test_center_members import enable, join
from tests.test_clubs import club
from tests.test_forms import event
from tests.test_inquiries import PUBLIC, message
from tests.test_operator_workspace import enter, path
from tests.test_platform_console import BASE, change, staff


def test_admin_matches_are_bounded_literal_and_site_scoped(trial):
    t = trial
    ref = resource(t, name="봄 연습실")
    item = resource(t, "item", name="봄 마이크")
    second = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    elsewhere = resource(t, name="봄 소회의실", site=second)
    club(t, "봄 리듬 밴드")
    entry = event(t)
    booking = t.admin(
        "POST",
        "/reservations",
        dict(
            site_id=t.site, user_id=t.person, service="봄 강좌", starts=epoch(), ends=epoch() + 900
        ),
        201,
    )["id"]
    ids = {t.create_person("TEST-MATCH-" + str(i)) for i in range(6)}
    first = t.admin("GET", "/search?q=test")
    second_page = t.admin("GET", "/search?q=test&offset=5")
    assert first["has_more"] and len(first["people"]) == 5
    assert "has_more" not in second_page and len(second_page["people"]) == 2
    assert {p["id"] for p in first["people"] + second_page["people"]} == ids | {t.person}
    assert not t.admin("GET", "/search?q=test&offset=10")["people"]
    t.admin("GET", "/search?q=test&offset=-1", status=422)
    t.create_person("TEST01-LONGER")
    assert t.admin("GET", "/people?q=TEST01&limit=1")["items"][0]["id"] == t.person
    person = t.admin("GET", "/search?q=test01")["people"][0]
    assert person["id"] == t.person
    assert set(person) == {"id", "employee_no", "name", "affiliation"}
    assert t.admin("GET", "/search?q=창작실")["events"][0]["id"] == entry["id"]
    results = t.admin("GET", "/search?q=봄&site_id=" + t.site)
    assert {r["id"] for r in results["resources"]} == {ref, item}
    assert results["clubs"][0]["name"] == "봄 리듬 밴드"
    assert results["bookings"][0]["id"] == booking
    assert t.admin("GET", "/search?q=강좌 TEST01")["bookings"][0]["id"] == booking
    for q in [
        "봄연습실",
        "연습실 봄",
        "본사 연습실",
        unicodedata.normalize("NFD", "봄 연습실"),
        ref,
    ]:
        assert [row["id"] for row in t.admin("GET", "/search?q=" + q)["resources"]] == [ref]
    assert not t.admin("GET", "/search?q=직원test")["people"]
    assert t.admin("GET", "/reservations?booking_id=" + booking)["total"] == 1
    for q in ["%25", "_", "%20", "%5C", "·"]:
        assert not any(t.admin("GET", "/search?q=" + q).values())
    t.admin("GET", "/search?q=" + "a" * 81, status=422)
    t.admin("GET", "/search?q=%00", status=422)
    password = secrets.token_urlsafe(22)
    create_admin(t.slug, "auditor-search", password, "auditor", UUID(second))
    t.login("auditor-search", password)
    scoped = t.admin("GET", "/search?q=봄")
    assert [r["id"] for r in scoped["resources"]] == [elsewhere]
    assert "clubs" not in scoped and not scoped["bookings"]
    assert not t.admin("GET", "/search?q=test")["people"]
    assert t.admin("GET", "/reservations?booking_id=" + booking)["total"] == 0
    t.admin("GET", "/search?q=봄&site_id=" + t.site, status=403)
    other = Trial(t.http, t.cfg, t.authority)
    assert not any(other.admin("GET", "/search?q=봄").values())


def test_only_owners_can_use_private_account_identifiers(trial):
    t = trial
    enable(t)
    web = join(t, "owner-search-id", "김검색")
    by_number = t.admin("GET", "/search?q=" + web.number)["people"]
    assert by_number and by_number[0]["employee_no"] == web.number
    assert t.admin("GET", "/search?q=OWNER-search-id")["people"] == by_number
    assert set(by_number[0]) == {"id", "name", "affiliation", "employee_no"}
    other = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    assert not t.admin("GET", "/search?q=owner-search-id&site_id=" + other)["people"]
    for role in ("manager", "auditor"):
        password = secrets.token_urlsafe(22)
        create_admin(t.slug, "search-" + role, password, role, UUID(t.site))
        t.login("search-" + role, password)
        assert not t.admin("GET", "/search?q=owner-search-id")["people"]
        assert t.admin("GET", "/search?q=김검색")["people"] == by_number


def test_application_matches_are_scoped_and_drop_expired_member_lookups(trial, monkeypatch):
    t = trial
    asset = resource(t, name="검색실")
    draft = application(t, "room", asset)
    draft["member_id"] = t.person
    draft["contact"]["name"] = "시험 직원"
    ref = submit(t, draft)
    rows = t.admin("GET", "/search?q=시험직원 검색실")["applications"]
    assert len(rows) == 1 and rows[0]["id"] == ref
    assert set(rows[0]) == {
        "id",
        "site_id",
        "kind",
        "version",
        "starts",
        "site_name",
        "name",
        "state",
    }
    assert t.admin("GET", "/search?q=" + ref)["applications"] == rows
    assert not t.admin("GET", "/search?q=01000000000")["applications"]
    other = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    assert not t.admin("GET", "/search?q=검색실&site_id=" + other)["applications"]
    with monkeypatch.context() as patch:
        patch.setattr(unified_search, "epoch", lambda: draft["ends"] + unified_search.KEEP)
        assert not t.admin("GET", "/search?q=TEST01")["applications"]
        assert t.admin("GET", "/search?q=검색실")["applications"][0]["state"] == "expired"
    password = secrets.token_urlsafe(22)
    create_admin(t.slug, "audit-search", password, "auditor", UUID(t.site))
    t.login("audit-search", password)
    assert not t.admin("GET", "/search?q=TEST01")["applications"]
    assert t.admin("GET", "/search?q=검색실")["applications"] == rows


@pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 DB 필요")
def test_operator_receipt_only_and_workspace_contract(trial):
    t = trial
    resource(t, name="꽃 강의실")
    url = BASE + "/search"
    assert t.http.get(url + "?q=test").status_code == 401
    headers = staff(t)
    found = t.http.get(url, params={"q": t.slug}, headers=headers)
    assert found.status_code == 200 and found.headers["cache-control"] == "no-store"
    assert found.json()["organizations"] == [dict(id=t.org, name="검증 사업부", slug=t.slug)]
    assert set(found.json()) == {"organizations", "approvals"}
    for term in ("검증사업부", "사업부 검증", t.org):
        matches = t.http.get(
            url, params={"q": term + " " + t.slug if term != t.org else term}, headers=headers
        )
        assert matches.json()["organizations"] == found.json()["organizations"]
    lead = message()
    receipt = t.http.post(PUBLIC, json=lead).json()["receipt"]
    assert "inquiries" not in t.http.get(url + "?q=" + receipt[:-1], headers=headers).json()
    assert t.http.get(url + "?q=" + receipt.lower(), headers=headers).json()["inquiries"] == [
        {"receipt": receipt}
    ]
    assert t.http.get(url, params={"q": receipt.replace("-", "")}, headers=headers).json()[
        "inquiries"
    ] == [{"receipt": receipt}]
    assert (
        "inquiries"
        not in t.http.get(url, params={"q": receipt, "offset": 5}, headers=headers).json()
    )
    workspace = path(t.org) + "/search?q=꽃"
    assert t.http.get(workspace, headers=headers).status_code == 403
    assert (
        t.http.get(workspace, headers=enter(t, headers)).json()["resources"][0]["name"]
        == "꽃 강의실"
    )
    org_url = BASE + "/organizations/" + t.org
    org = t.http.get(org_url, headers=headers).json()["organization"]
    flags = ["people", "member", "kiosk", "kiosk_login", "onsite", "clubs"]
    assert t.http.put(org_url, json=change(org, features=flags), headers=headers).status_code == 200
    t.login()
    assert set(t.admin("GET", "/search?q=꽃")) == {"people", "clubs"}
