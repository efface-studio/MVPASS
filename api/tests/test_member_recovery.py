"""Only synthetic approved members receive test recovery codes."""

import secrets
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import UUID

from facepass.manage import create_admin
from facepass.security import epoch
from tests.test_applications import resource
from tests.test_rental_rules import loan
from tests.test_web_members import Browser, codes, options


def issue(web, purpose="login", status=201):
    result = web.t.admin(
        "POST", web.path + "/recovery", {"purpose": purpose, "verified": True}, status
    )
    if status == 201:
        assert epoch() < result["expires_at"] <= epoch() + 600
        assert set(result) == {"code", "expires_at"}
        return result["code"]


def test_approval_role_site_and_origin(trial):
    t = trial
    options(t)
    web = Browser(t)
    ref = web.signup()
    web.path = f"/members/{t.site}/{ref}"
    issue(web, status=404)
    web.approve(ref)
    other = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    data = {"purpose": "login", "verified": True}
    t.admin("POST", f"/members/{other}/{ref}/recovery", data, 404)
    t.admin("POST", web.path + "/recovery", {**data, "verified": False}, 422)
    t.admin("POST", web.path + "/recovery", {**data, "purpose": "unknown"}, 422)
    code = issue(web)
    web.send("POST", "recovery/login", {"code": code}, 403, {"origin": "https://another.invalid"})
    password = secrets.token_urlsafe(24)
    create_admin(t.slug, "desk", password, "manager", UUID(t.site))
    t.login("desk", password)
    issue(web, "password", 403)


def test_recovery_is_scoped_single_use_and_expires(trial, monkeypatch):
    from facepass import member_recovery

    web = Browser(trial).active()
    old, code = issue(web), issue(web)
    web.send("POST", "recovery/login", {"code": old}, 400)
    web.send("POST", "recovery/password", {"code": code, "password": secrets.token_urlsafe()}, 400)
    slug = "tenant-" + secrets.token_hex(8)
    create_admin(slug, "owner", secrets.token_urlsafe(24), name="별도 기관")
    web.send("POST", "recovery/login", {"code": code}, 400, {"x-organization": slug})
    assert web.send("POST", "recovery/login", {"code": code.lower().replace("-", " ")}) == {
        "login": web.auth["login"]
    }
    web.send("POST", "recovery/login", {"code": code}, 400)
    web.send("GET", "me")
    expired = issue(web)
    monkeypatch.setattr(member_recovery, "epoch", lambda: epoch() + 600)
    web.send("POST", "recovery/login", {"code": expired}, 400)


def test_reset_ends_sessions_qr_and_kiosk_grants(trial, monkeypatch):
    t = trial
    web = Browser(t, "samplelogin").active()
    raw = codes(monkeypatch)
    web.send("POST", "qr")
    d, _ = t.pair(t.site, "android", "attendance")
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    item = resource(t, "item", 1, "회원 대여")
    draft = loan(t, "", item)
    draft.pop("key")
    grant = d.post("member-login", {**web.auth, "intent": "service"})["grant"]
    second, _ = t.pair(t.site, "ipados", "attendance")
    login_code = issue(web)
    code = issue(web, "password")
    web.send("POST", "recovery/login", {"code": code}, 400)
    for invalid in ("       a", web.auth["login"]):
        web.send("POST", "recovery/password", {"code": code, "password": invalid}, 422)
    web.send("GET", "me")
    new = secrets.token_urlsafe(24)
    payload = {"code": code.replace("-", ""), "password": new}
    web.send("POST", "recovery/password", payload, 204)
    web.send("POST", "recovery/password", payload, 400)
    web.send("POST", "recovery/login", {"code": login_code}, 400)
    web.send("GET", "me", expect=401)
    assert second.post("member-qr", {"code": raw[-1]})["action"] == "invalid"
    d.post("apply", {"kind": "item", "submission": draft, "grant": grant}, 403)
    web.send("POST", "login", web.auth, 401)
    assert d.post("member-login", web.auth)["action"] == "invalid"
    web.auth["password"] = new
    web.login()
    assert d.post("member-login", web.auth)["action"] == "attended"


def test_disabling_member_permanently_revokes_code(trial):
    t = trial
    web = Browser(t).active()
    code = issue(web)
    for enabled in (False, True):
        t.admin(
            "PUT",
            f"/people/{web.person}/sites/{t.site}",
            {**t.permission, "service_only": True, "enabled": enabled},
            204,
        )
        if not enabled:
            issue(web, "password", 404)
    web.send("POST", "recovery/login", {"code": code}, 400)


def test_racing_recovery_requests_consume_once(trial):
    web = Browser(trial).active()
    code = issue(web, "password")

    def redeem(_):
        response = trial.http.post(
            "/v1/member/recovery/password",
            headers=web.headers,
            json={"code": code, "password": secrets.token_urlsafe(20)},
        )
        return response.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(redeem, range(2))) == [204, 400]


def test_inflight_old_password_cannot_start_session_after_reset(trial, monkeypatch):
    from facepass import members

    web = Browser(trial).active()
    code = issue(web, "password")
    checked, resume = Event(), Event()
    original = members.passwords

    class DelayedCheck:
        @staticmethod
        def verify(value, candidate):
            result = original.verify(value, candidate)
            checked.set()
            assert resume.wait(10)
            return result

    monkeypatch.setattr(members, "passwords", DelayedCheck)
    with ThreadPoolExecutor(max_workers=1) as pool:
        login = pool.submit(web.send, "POST", "login", web.auth, 401)
        try:
            assert checked.wait(5)
            new = secrets.token_urlsafe(24)
            web.send("POST", "recovery/password", {"code": code, "password": new}, 204)
        finally:
            resume.set()
        login.result(timeout=5)
    web.send("GET", "me", expect=401)
    web.auth["password"] = new
    web.login()
