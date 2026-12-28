"""An assisted registration creates one person, permission and optional login."""

import os
import secrets
from uuid import UUID

import psycopg
import pytest

from facepass.manage import create_admin
from tests.support import ADMIN
from tests.test_visits import make_service, mint
from tests.test_web_members import Browser, options


def profile(t, web, number="ISSUED01"):
    return {
        "employee_no": number,
        "name": "등록 시험",
        "affiliation": "테스트",
        "site_id": t.site,
        "permission": {**t.permission, "service_only": True},
        "member": web.auth,
    }


def test_owner_issues_account_with_signup_closed(trial):
    t = trial
    web = Browser(t, "Desk.A_01")
    options(t, opened=False)
    result = t.admin("POST", "/people", profile(t, web), 201)
    assert list(result) == ["id"]
    rows = t.admin("GET", f"/members/{t.site}?pending=false")
    assert rows["items"][0]["login"] == "desk.a_01"
    assert rows["items"][0]["employee_no"] == "ISSUED01"
    assert t.admin("GET", f"/members/{t.site}")["total"] == 0
    assert web.auth["password"] not in str(rows) + t.http.get(ADMIN + "/audit").text
    web.login()
    assert web.send("GET", "me")["name"] == "등록 시험"
    d, _ = t.pair(t.site, "ios", "attendance")
    assert t.admin("GET", "/visits")["total"] == 0
    assert d.post("member-login", web.auth)["action"] == "attended"


def test_duplicate_does_not_leave_a_person_or_claim_pending_signup(trial):
    t = trial
    web = Browser(t, "pending")
    options(t)
    ref = web.signup()
    data = profile(t, web)
    data["member"] = {"login": "PENDING", "password": secrets.token_urlsafe(20)}
    t.admin("POST", "/people", data, 409)
    assert t.admin("GET", "/people?q=ISSUED01")["total"] == 0
    assert t.admin("GET", "/members/" + t.site)["items"][0]["id"] == ref
    web.approve(ref)
    web.login()


def test_member_login_is_tenant_scoped(trial):
    t = trial
    web = Browser(t, "CommonLogin")
    t.admin("POST", "/people", profile(t, web), 201)
    other = make_service(t)
    other_web = Browser(other, "commonlogin")
    other.admin("POST", "/people", profile(other, other_web), 201)
    other_web.send("POST", "login", web.auth, 401)
    other_web.login()
    web.login()


def test_incomplete_and_invalid_credentials_are_not_saved(trial):
    t = trial
    web = Browser(t)
    for fields in (
        {"login": "reader"},
        {"password": web.auth["password"]},
        {"login": "a b", "password": web.auth["password"]},
        {"login": "reader", "password": "short"},
        {"login": "username", "password": "username"},
    ):
        response = t.admin("POST", "/people", {**profile(t, web), "member": fields}, 422)
        assert web.auth["password"] not in str(response)
    assert t.admin("GET", "/people?q=ISSUED01")["total"] == 0


@pytest.mark.parametrize("platform", ["ios", "android", "windows"])
def test_kiosk_links_only_its_new_user_and_consumes_grant(trial, platform):
    t = trial
    d, _ = t.pair(t.site, platform, "attendance")
    key = t.admin(
        "POST", f"/devices/{d.id}/operator-key", {"valid_until": t.permission["ends"]}, 201
    )["key"]
    web = Browser(t, "kiosk-issued")
    unlock = d.post("operator", {"key": key})
    assert unlock["can_issue_member"] is True
    body = {
        "name": "현장 회원",
        "affiliation": "안내",
        "grant": unlock["grant"],
        "member": web.auth,
    }
    response = d.post("register", body)
    assert response["action"] == "registered" and web.auth["password"] not in str(response)
    assert d.post("register", body)["action"] == "rejected"
    body.update(name="중복 테스트", grant=d.post("operator", {"key": key})["grant"])
    refused = d.post("register", body)
    assert refused["action"] == "rejected" and refused["reason"] == "member_login_taken"
    assert d.post("register", body)["action"] == "rejected"
    assert t.admin("GET", "/people?q=중복")["total"] == 0
    assert t.admin("GET", "/visits")["total"] == 0
    web.login()
    assert web.send("GET", "me")["name"] == "현장 회원"
    assert d.post("member-login", web.auth)["action"] == "attended"


def test_disabled_members_cannot_be_provisioned_even_after_unlock(trial):
    t = make_service(trial)
    key = mint(t)
    before = t.device.post("operator", {"key": key})
    assert before["can_issue_member"]
    web = Browser(t)
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.organizations SET features=ARRAY['people','kiosk'] WHERE id=%s", (t.org,)
        )
    t.admin("POST", "/people", profile(t, web), 403)
    data = {"grant": before["grant"], "name": "제한 회원", "affiliation": "안내"}
    rejected = t.device.post("register", {**data, "member": web.auth})
    assert rejected["action"] == "rejected" and rejected["reason"] == "member_unavailable"
    assert t.admin("GET", "/people?q=제한")["total"] == 0
    after = t.device.post("operator", {"key": key})
    assert not after["can_issue_member"]
    assert t.device.post("register", {**data, "grant": after["grant"]})["action"] == "registered"


def test_site_manager_key_cannot_issue_member_login(trial):
    t = make_service(trial)
    password = secrets.token_urlsafe(26)
    create_admin(t.slug, "manager", password, "manager", UUID(t.site))
    t.login("manager", password)
    key = mint(t)
    grant = t.device.post("operator", {"key": key})
    assert not grant["can_issue_member"]
    body = {"grant": grant["grant"], "name": "권한 시험", "affiliation": "안내"}
    answer = t.device.post("register", {**body, "member": Browser(t).auth})
    assert answer["action"] == "rejected"
    assert t.admin("GET", "/people?q=권한")["total"] == 0
    body.update(grant=t.device.post("operator", {"key": key})["grant"])
    assert t.device.post("register", body)["action"] == "registered"
