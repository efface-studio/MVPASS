"""The member changes only their own password, with synthetic accounts and credentials."""

import secrets
from concurrent.futures import ThreadPoolExecutor

from facepass.manage import create_admin
from facepass.members import COOKIE
from tests.test_applications import resource
from tests.test_member_recovery import issue
from tests.test_rental_rules import loan
from tests.test_web_members import Browser, codes


def change(web):
    return {"current": web.auth["password"], "password": secrets.token_urlsafe(24)}


def test_verified_change_ends_only_own_sessions_and_codes(trial, monkeypatch):
    web = Browser(trial, "active-reader").active()
    other_cookie = trial.http.cookies.get(COOKIE)
    trial.http.cookies.delete(COOKIE)
    # Also have another member signed in at this site.
    neighbour = Browser(trial, "other-reader").active()
    neighbour_cookie = trial.http.cookies.get(COOKIE)
    trial.http.cookies.delete(COOKIE)
    web.login()
    raw = codes(monkeypatch)
    web.send("POST", "qr")
    recovery = issue(web, "password")
    lookup = issue(web)
    desk, _ = trial.pair(trial.site, "android", "attendance")
    trial.admin("PUT", "/portals/" + trial.site + "/kiosk", {"enabled": True})
    item = resource(trial, "item", 1, "회원 대여")
    draft = loan(trial, "", item)
    draft.pop("key")
    grant = desk.post("member-login", {**web.auth, "intent": "service"})["grant"]
    payload = change(web)
    web.send("PUT", "password", payload, 204)
    assert not trial.http.cookies.get(COOKIE)
    web.send("GET", "me", expect=401)
    web.send("GET", "me", expect=401, headers={"cookie": f"{COOKIE}={other_cookie}"})
    neighbour.send("GET", "me", headers={"cookie": f"{COOKIE}={neighbour_cookie}"})
    assert desk.post("member-qr", {"code": raw[-1]})["action"] == "invalid"
    desk.post("apply", {"kind": "item", "submission": draft, "grant": grant}, 403)
    web.send("POST", "recovery/login", {"code": lookup}, 400)
    web.send(
        "POST", "recovery/password", {"code": recovery, "password": secrets.token_urlsafe()}, 400
    )
    web.send("POST", "login", web.auth, 401)
    assert desk.post("member-login", web.auth)["action"] == "invalid"
    web.auth["password"] = payload["password"]
    web.login()
    assert desk.post("member-login", web.auth)["action"] == "attended"
    audit = trial.admin("GET", "/audit")
    assert sum(log["action"] == "member.password_changed" for log in audit) == 1
    assert not any(value in str(audit) for value in payload.values())


def test_change_uses_session_tenant_origin_and_current_password(trial):
    web = Browser(trial, "account-login").active()
    payload = change(web)
    slug = "tenant-" + secrets.token_hex(7)
    create_admin(slug, "owner", secrets.token_urlsafe(24), name="독립 기관")
    for header, status in [
        ({"origin": "https://elsewhere.invalid"}, 403),
        ({"x-csrf": ""}, 403),
        ({"cookie": ""}, 401),
        ({"x-organization": slug}, 401),
    ]:
        web.send("PUT", "password", payload, status, header)
    web.send("PUT", "password", {**payload, "login": web.auth["login"]}, 422)
    web.send("PUT", "password", {**payload, "current": secrets.token_urlsafe()}, 403)
    for invalid in (web.auth["login"].upper(), payload["current"], " " * 12, "a" * 257):
        web.send("PUT", "password", {**payload, "password": invalid}, 422)
    web.send("GET", "me")
    web.login()


def test_wrong_password_attempt_limit_survives_relogin(trial):
    web = Browser(trial).active()
    payload = change(web)
    for _ in range(8):
        web.send("PUT", "password", {**payload, "current": secrets.token_urlsafe()}, 403)
    web.login()
    web.send("PUT", "password", payload, 429)
    web.send("GET", "me")


def test_only_one_simultaneous_change_is_applied(trial):
    web = Browser(trial).active()
    payloads = [change(web), change(web)]
    headers = {**web.headers, "cookie": f"{COOKIE}={trial.http.cookies.get(COOKIE)}"}

    def update(body):
        return trial.http.put("/v1/member/password", headers=headers, json=body).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(update, payloads))
    assert sorted(results) == [204, 401]
    web.send(
        "POST", "login", {**web.auth, "password": payloads[results.index(401)]["password"]}, 401
    )
    web.auth["password"] = payloads[results.index(204)]["password"]
    web.login()
