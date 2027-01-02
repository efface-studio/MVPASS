"""Verify account projections, administrative filters and scope boundaries."""

import os
import secrets
from uuid import UUID

import pytest

from facepass.manage import create_admin
from tests.support import ADMIN, Trial
from tests.test_operator_workspace import enter, path
from tests.test_platform_console import BASE, staff
from tests.test_sheets import opened
from tests.test_web_members import Browser

control = pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 설정 필요")


def linked(t, login="library42"):
    web = Browser(t, login).active()
    t.admin(
        "PUT",
        f"/people/{web.person}",
        {"employee_no": "P-011", "name": "시험 회원", "enabled": True},
    )
    return web.person


def test_web_login_requires_organization_owner_and_respects_selected_site(trial):
    t = trial
    person = linked(t)
    assert all("web_login" not in p for p in t.admin("GET", "/people")["items"])
    assert not t.admin("GET", "/people?q=library42")["items"]
    selected = t.admin("GET", "/people?account=all&q=LIBRARY42")
    assert selected["total"] == 1 and selected["items"][0]["id"] == person
    assert selected["items"][0]["web_login"] == "library42"
    assert [p["id"] for p in t.admin("GET", "/people?account=unlinked")["items"]] == [t.person]
    other = t.admin("POST", "/sites", {"name": "분관"}, 201)["id"]
    t.admin("PUT", f"/people/{person}/sites/{other}", t.permission, 204)
    assert t.admin("GET", f"/people?account=linked&site_id={other}")["total"] == 0
    assert t.admin("GET", f"/people?account=all&site_id={other}")["items"][0]["web_login"] is None
    assert "회원 아이디" not in opened(t.http.get(ADMIN + "/people?excel=true"))[0]
    t.admin("GET", "/people?account=invalid", status=422)
    for role in ("manager", "auditor"):
        password = secrets.token_urlsafe(20)
        create_admin(t.slug, role, password, role, UUID(t.site))
        t.login(role, password)
        t.admin("GET", "/people?account=all", status=403)
        t.admin("GET", "/people?account=unlinked&excel=true", status=403)


@control
def test_same_web_login_different_organizations_and_scoped_workbook(trial):
    first = linked(trial)
    other = Trial(trial.http, trial.cfg, trial.authority)
    second = linked(other)
    assert first != second
    headers = staff(trial)
    for t, person in [(trial, first), (other, second)]:
        scoped = enter(t, headers)
        endpoint = path(t.org) + "/people?account=linked&q=library42"
        result = t.http.get(endpoint, headers=scoped).json()
        assert result["total"] == 1 and result["items"][0]["id"] == person
        labels, n = opened(t.http.get(endpoint + "&excel=true", headers=scoped))
        assert n == 1 and "회원 아이디" in labels and "library42" in labels
        assert "P-011" in labels


@control
def test_staff_filters_share_the_same_export_and_unfiltered_owner_guard(trial):
    t = trial
    headers = staff(t)
    endpoint = BASE + f"/organizations/{t.org}/administrators"
    password = secrets.token_urlsafe(20)
    create_admin(t.slug, "localdesk", password, "manager", UUID(t.site))
    create_admin(t.slug, "auditing", secrets.token_urlsafe(20), "auditor", UUID(t.site))
    t.login("localdesk", password)
    filters = f"?role=manager&site_id={t.site}&q=Desk&connected=true&enabled=true"
    result = t.http.get(endpoint + filters, headers=headers).json()
    assert result["owners"] == 1
    assert [a["login"] for a in result["admins"]] == ["localdesk"]
    labels, n = opened(t.http.get(endpoint + filters + "&excel=true", headers=headers))
    assert n == 1 and "localdesk" in labels and "auditing" not in labels
    assert not t.http.get(endpoint + filters.replace("manager", "auditor"), headers=headers).json()[
        "admins"
    ]
    assert [
        a["login"]
        for a in t.http.get(endpoint + "?role=auditor&connected=false", headers=headers).json()[
            "admins"
        ]
    ] == ["auditing"]
    assert t.http.get(endpoint + "?role=invalid", headers=headers).status_code == 422


@control
def test_account_switcher_counts_only_the_bound_organization(trial):
    url = BASE + "/account-scopes"
    assert trial.http.get(url + "?view=people").status_code == 401
    linked(trial)
    other = Trial(trial.http, trial.cfg, trial.authority)
    create_admin(other.slug, "localdesk", secrets.token_urlsafe(20), "manager", UUID(other.site))
    headers = staff(trial)
    for view, expected in (("staff", (1, 2)), ("people", (2, 1))):
        for t, count in zip((trial, other), expected, strict=True):
            result = trial.http.get(f"{url}?view={view}&current={t.org}", headers=headers)
            first = result.json()["items"][0]
            assert first["id"] == t.org and first["count"] == count
            assert set(first) == {"id", "name", "slug", "count"}


@control
def test_selected_administrators_must_all_match_organization_and_filters(trial):
    other = Trial(trial.http, trial.cfg, trial.authority)
    headers = staff(trial)
    create_admin(trial.slug, "localdesk", secrets.token_urlsafe(20), "manager", UUID(trial.site))

    def path_for(t):
        return BASE + f"/organizations/{t.org}/administrators"

    def get(query):
        return trial.http.get(path_for(trial) + query, headers=headers)

    accounts = {a["login"]: a["id"] for a in get("").json()["admins"]}
    foreign = trial.http.get(path_for(other), headers=headers).json()["admins"][0]["id"]
    picked = "&picked=" + accounts["localdesk"]
    export = "?excel=true" + picked
    labels, n = opened(get(export))
    assert n == 1 and "localdesk" in labels
    assert opened(get(export + "&picked=" + accounts["owner"]))[1] == 2
    assert get("?" + picked[1:]).status_code == 422
    assert get("?excel=true" + picked * 26).status_code == 422
    for extra in (picked, "&role=auditor", "&enabled=false", "&picked=" + foreign):
        assert get(export + extra).status_code == 409


@control
def test_all_accounts_keep_tenant_identity_in_pages_and_selected_exports(trial):
    login = "cross" + secrets.token_hex(4)
    url = BASE + "/accounts?view=people&account=linked&q=" + login
    first = linked(trial, login)
    other = Trial(trial.http, trial.cfg, trial.authority)
    second = linked(other, login)
    assert trial.http.get(url).status_code == 401
    headers = staff(trial)

    def get(path):
        return trial.http.get(path, headers=headers)

    keys = {(str(trial.org), first), (str(other.org), second)}
    pages = [get(url + f"&limit=1&offset={i}").json() for i in range(3)]
    assert [p["total"] for p in pages] == [2, 2, 2]
    assert not pages[-1]["items"]
    assert {(r["org_id"], r["id"]) for page in pages for r in page["items"]} == keys
    assert all("permissions" not in r for page in pages for r in page["items"])
    export = url + "&excel=true"
    assert opened(get(export))[1] == 2
    labels, n = opened(get(export + f"&picked={trial.org}/{first}"))
    assert (
        n == 1
        and "기관 주소" in labels
        and trial.slug + ".mvpass.kr" in labels
        and other.slug + ".mvpass.kr" not in labels
    )
    assert get(export + f"&picked={other.org}/{first}").status_code == 409
    assert get(export + "&picked=bad").status_code == 422
    assert get(url + "&role=owner").status_code == 422
    for t in (trial, other):
        create_admin(t.slug, "samedesk", secrets.token_urlsafe(20), "manager", UUID(t.site))
    staff_url = BASE + "/accounts?view=staff&role=manager&q=samedesk&connected=false"
    accounts = get(staff_url + "&limit=1&offset=1").json()
    assert accounts["total"] == 2 and len(accounts["items"]) == 1
    row = accounts["items"][0]
    assert row["login"] == "samedesk"
    assert opened(get(staff_url + f"&excel=true&picked={row['org_id']}/{row['id']}"))[1] == 1
