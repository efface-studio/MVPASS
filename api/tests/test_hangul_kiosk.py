"""The public spelling and DNS label route to the same kiosk inside one organization."""

import os
import secrets
import unicodedata

import pytest

from facepass.manage import create_admin
from tests.support import ADMIN
from tests.test_face_approvals import ANDROID, connect_kiosk, listing
from tests.test_kiosk_accounts import CREATE, device, issue, new, sign_in
from tests.test_kiosk_accounts import app as app
from tests.test_platform_console import BASE, staff
from tests.test_sheets import opened


def add_center(t):
    name = "중구청소년센터-" + secrets.token_hex(4)
    t.slug = name.encode("idna").decode("ascii")
    t.org = str(create_admin(t.slug, "owner", t.password, name="중구청소년센터"))
    t.login()
    t.site = t.admin("POST", "/sites", {"name": "본관"}, 201)["id"]
    return name


@pytest.fixture
def center(trial):
    return trial, add_center(trial)


@pytest.mark.parametrize("platform", ["ios", "ipados", "android", "windows"])
def test_hangul_pairing_uses_one_account_for_both_spellings(center, app, platform):
    t, name = center
    data = new(t, platform=platform)
    identity, account = issue(t, data)
    t.admin("POST", CREATE, new(t, platform=platform), 409)
    label = name + ".lobby"
    for spelling in (label, account["login"], unicodedata.normalize("NFD", label)):
        invite = sign_in(app, dict(account, login=spelling))
        assert (invite["device_id"], invite["org_id"]) == (identity, t.org)
    unit, proof = device(app, t, invite, platform)
    assert unit.post("pair", proof)["action"] == "paired"
    sign_in(app, account, 409)
    sign_in(app, dict(account, login=label), 409)


def test_same_suffix_in_two_centers_is_not_the_same_account(trial, app):
    first, login = issue(trial, new(trial))
    name = add_center(trial)
    second, other = issue(trial, new(trial))
    display = dict(other, login=name + ".lobby")
    sign_in(app, dict(login, password=other["password"]), 401)
    sign_in(app, dict(display, password=login["password"]), 401)
    assert sign_in(app, login)["device_id"] == first
    assert sign_in(app, display)["device_id"] == second


def test_spelling_does_not_split_attempt_bucket(center, app):
    t, name = center
    _, account = issue(t, new(t))
    wrong = dict(account, password=secrets.token_urlsafe(20))
    for i in range(8):
        sign_in(app, wrong if i % 2 else dict(wrong, login=name + ".lobby"), 401)
    sign_in(app, account, 429)


def test_public_login_is_not_a_password(center):
    t, name = center
    for prefix in (name, t.slug, unicodedata.normalize("NFD", name)):
        data = new(t)
        data["account"]["password"] = prefix + ".lobby"
        t.admin("POST", CREATE, data, 422)


def test_admin_history_and_device_workbook_show_public_login(center):
    t, name = center
    identity, account = issue(t, new(t))
    public = name + ".lobby"
    for value in (public, account["login"]):
        rows = t.admin("GET", "/audit?limit=10&by=target&q=" + value)["items"]
        assert rows and all(
            r["target_id"] == identity and r["target_kiosk"] == public for r in rows
        )
    labels, n = opened(
        t.http.post(ADMIN + "/exports/devices.xlsx", json={"ids": [identity], "site_id": t.site})
    )
    assert n == 1 and public in labels and account["login"] not in labels


@pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 DB 필요")
def test_platform_search_and_approvals_match_either_spelling(center, app):
    t, name = center
    unit = connect_kiosk(t, app, platform="android")
    unit.post("sync", ANDROID)
    csrf = staff(t)
    for value in (
        name + ".lobby",
        t.slug + ".lobby",
        unicodedata.normalize("NFD", name) + ".lobby",
    ):
        response = t.http.get(BASE + "/search", params={"q": value}, headers=csrf)
        assert response.status_code == 200
        assert [r["device_id"] for r in response.json()["approvals"]] == [unit.id]
        assert [r["device_id"] for r in listing(t, q=value)["items"]] == [unit.id]


def test_only_a_valid_korean_address_can_prefix_a_kiosk_login(app):
    for invalid in (
        "교육관.로비",
        "교육관.l",
        "교육관..lobby",
        "교육관。lobby",
        "교육관．lobby",
        "교육관 .lobby",
        "교육관.mvpass.kr.lobby",
        "교육관-._id",
        "교육관.-id",
        "한글/관.id",
        "xn--invalid-.id",
        "admin.lobby",
        "ㄱㄱ.lobby",
        "a" * 61 + "가.lobby",
    ):
        sign_in(
            app, {"login": invalid, "platform": "ios", "password": secrets.token_urlsafe()}, 422
        )
