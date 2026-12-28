"""Cross-domain results stay inside the active role, tenant, site and contract."""

import os
import secrets
from uuid import UUID

import pytest

from facepass.manage import create_admin
from facepass.security import epoch
from tests.support import Trial
from tests.test_applications import resource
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
    for i in range(6):
        t.create_person("TEST-MATCH-" + str(i))
    assert len(t.admin("GET", "/search?q=test")["people"]) == 5
    person = t.admin("GET", "/search?q=test01")["people"][0]
    assert person["id"] == t.person
    assert set(person) == {"id", "employee_no", "name", "affiliation"}
    assert t.admin("GET", "/search?q=창작실")["events"][0]["id"] == entry["id"]
    results = t.admin("GET", "/search?q=봄&site_id=" + t.site)
    assert {r["id"] for r in results["resources"]} == {ref, item}
    assert results["clubs"][0]["name"] == "봄 리듬 밴드"
    assert results["bookings"][0]["id"] == booking
    assert t.admin("GET", "/reservations?booking_id=" + booking)["total"] == 1
    for q in ["%25", "_", "%20"]:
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
    lead = message()
    receipt = t.http.post(PUBLIC, json=lead).json()["receipt"]
    assert "inquiries" not in t.http.get(url + "?q=" + receipt[:-1], headers=headers).json()
    assert t.http.get(url + "?q=" + receipt.lower(), headers=headers).json()["inquiries"] == [
        {"receipt": receipt}
    ]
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
