"""Provider requests are intercepted. All identities, keys and memberships are synthetic."""

import os
import secrets
from dataclasses import replace
from urllib.parse import parse_qs, urlsplit

import psycopg
import pytest

from facepass import oauth_providers
from facepass.db import bind
from facepass.manage import create_admin
from facepass.member_oauth import BROWSER
from facepass.oauth_clients import PROVIDERS
from tests.test_center_members import account, child, db, enable
from tests.test_platform_console import BASE, staff
from tests.test_web_members import Browser

pytestmark = pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 계정 필요")
ROOT = "/v1/member/oauth"
GLOBAL = BASE + "/oauth"
APEX = "https://mvpass.kr"


def visit(t, slug):
    origin = f"https://{slug}.mvpass.kr" if slug else APEX
    t.http.base_url = origin
    t.http.headers["origin"] = origin


def enable_providers(org, *providers):
    with db() as conn:
        conn.execute(
            """UPDATE fp.organizations SET features=array(SELECT value FROM unnest(features)
            AS value WHERE value NOT LIKE 'oauth%%') || %s::text[],revision=revision+1 WHERE id=%s""",
            (["oauth_" + p for p in providers], org),
        )


class Flow:
    def __init__(self, t, monkeypatch, *, existing=True):
        self.t = t
        self.web = Browser(t)
        if existing:
            self.web.active()
        self.http = t.http
        self.http.app.state.settings = replace(
            t.cfg, origin=APEX, tenant_domain="mvpass.kr", platform_origin="https://admin.mvpass.kr"
        )
        visit(t, "admin")
        self.csrf = staff(t)
        self.calls = 0
        self.subject = secrets.randbelow(2**40) + 1
        self.key = secrets.token_urlsafe(22)
        self.secret = secrets.token_urlsafe(24)
        self.bearer = secrets.token_urlsafe(24)
        self.code = secrets.token_urlsafe(24)
        self.state = None

        def provider(endpoint, *, form=None, token=None):
            self.calls += 1
            if endpoint in oauth_providers.TOKEN.values():
                assert form["client_id"] == self.key and form["client_secret"] == self.secret
                assert form["code"] == self.code and form["grant_type"] == "authorization_code"
                assert form["redirect_uri"] == f"{APEX}{ROOT}/{self.provider}/callback"
                if self.provider == "naver":
                    assert form["state"] == self.state
                else:
                    assert form["code_verifier"] == oauth_providers.verifier(t.cfg, self.state)
                return {"access_token": self.bearer, "token_type": "Bearer"}
            assert endpoint == oauth_providers.PROFILE[self.provider] and token == self.bearer
            return {
                "naver": {"resultcode": "00", "response": {"id": str(self.subject)}},
                "kakao": {"id": self.subject},
                "google": {"sub": str(self.subject)},
            }[self.provider]

        monkeypatch.setattr(oauth_providers, "fetch", provider)

    def update(self, p, enabled=True, *, clear=False, keys=True):
        visit(self.t, "admin")
        status = self.http.get(GLOBAL)
        assert status.status_code == 200 and self.secret not in status.text
        old = next(r for r in status.json() if r["provider"] == p)
        payload = {"revision": old["revision"], "enabled": enabled, "clear": clear}
        if keys:
            payload.update(client_id=self.key, client_secret=self.secret)
        res = self.http.put(GLOBAL + "/" + p, json=payload, headers=self.csrf)
        assert res.status_code == 200 and self.secret not in res.text and self.key not in res.text
        assert self.http.put(GLOBAL + "/" + p, json=payload, headers=self.csrf).status_code == 409
        visit(self.t, self.t.slug)

    def setup(self, *providers):
        for provider in providers:
            self.update(provider)
        enable_providers(self.t.org, *providers)
        self.member = None

    def post(self, path, data=None, status=200):
        headers = {"x-csrf": self.member["csrf"]} if self.member else {}
        result = self.http.post(ROOT + "/" + path, json=data, headers=headers)
        assert result.status_code == status, (path, result.status_code)
        assert self.secret not in result.text and self.bearer not in result.text
        return result.json()

    def start(self, provider, options=None):
        self.provider = provider
        data = self.post(provider + "/start", options)
        assert data["url"].startswith(oauth_providers.AUTH[provider] + "?")
        params = parse_qs(urlsplit(data["url"]).query)
        assert params["redirect_uri"] == [APEX + ROOT + "/" + provider + "/callback"]
        assert params["client_id"] == [self.key]
        if provider != "naver":
            assert params["code_challenge_method"] == ["S256"]
        assert "client_secret" not in params and self.t.slug not in params["state"][0]
        self.state = params["state"][0]
        return self.state

    def callback(self, status=303, **extra):
        params = {"state": self.state, "code": self.code, **extra}
        url = APEX + ROOT + "/" + self.provider + "/callback"
        response = self.http.get(url, params=params, follow_redirects=False)
        assert response.status_code == status
        if status != 303:
            assert response.headers["content-type"].startswith("application/json")
            assert self.code not in response.text and self.state not in response.text
            assert "no-store" in response.headers["cache-control"]
            return
        target = response.headers["location"]
        assert target.startswith(str(self.http.base_url).rstrip("/") + "/#oauth=")
        assert not any(v in target for v in (self.code, self.bearer, self.secret))
        return target.split("#oauth=")[1]

    def complete(self, provider):
        self.start(provider)
        return self.post("complete", {"ticket": self.callback()})

    def logout(self):
        result = self.http.post("/v1/member/logout", headers={"x-csrf": self.member["csrf"]})
        assert result.status_code == 204
        self.member = None


@pytest.mark.parametrize("p", PROVIDERS)
def test_first_connection_login_and_revocation(trial, monkeypatch, p):
    f = Flow(trial, monkeypatch)
    f.setup(p)
    assert f.http.get(ROOT).json() == {"enabled": [p], "linked": []}
    f.start(p)
    assert f.http.get(ROOT + "/" + p + "/callback").status_code == 404
    ticket = f.callback()
    assert f.callback() == "failed" and f.calls == 2
    raw = f.http.cookies.get(BROWSER)
    f.http.cookies.clear()
    f.post("complete", {"ticket": ticket}, 400)
    f.http.cookies.set(BROWSER, raw, domain=trial.slug + ".mvpass.kr", path="/")
    result = f.post("complete", {"ticket": ticket})
    assert result["state"] == "connect" and not result["signed_in"]
    f.post("complete", {"ticket": ticket}, 400)
    body = {**f.web.auth, "ticket": result["ticket"]}
    f.post("connect", body, 422)
    body["consent"] = "member-social-v1"
    f.post("connect", {**body, "password": secrets.token_urlsafe(24)}, 400)
    f.member = f.post("connect", body)
    assert f.member["name"] == f.web.profile["name"]
    assert f.http.get(ROOT).json()["linked"] == [p]
    assert f.http.cookies.get(BROWSER) is None
    f.logout()
    result = f.complete(p)
    f.member = result["member"]
    assert result["state"] == "active" and f.http.get("/v1/member/me").status_code == 200
    enable_providers(trial.org)
    assert f.http.get("/v1/member/session").json() is None
    f.member = None
    f.post(p + "/start", status=403)
    enable_providers(trial.org, p)
    assert f.http.get("/v1/member/session").json() is None
    f.member = f.complete(p)["member"]
    f.post(p + "/remove", {"password": "invalid"}, 400)
    f.member = f.post(p + "/remove", {"password": f.web.auth["password"]})
    assert f.http.get(ROOT).json()["linked"] == []
    f.logout()
    assert f.complete(p)["state"] == "connect"


@pytest.mark.parametrize("provider", PROVIDERS)
def test_password_change_after_social_login_keeps_the_link(trial, monkeypatch, provider):
    f = Flow(trial, monkeypatch)
    f.setup(provider)
    pending = f.complete(provider)
    f.member = f.post(
        "connect", {**f.web.auth, "ticket": pending["ticket"], "consent": "member-social-v1"}
    )
    f.logout()
    f.member = f.complete(provider)["member"]
    new = secrets.token_urlsafe(24)

    def change(current):
        response = f.http.put(
            "/v1/member/password",
            headers={"x-csrf": f.member["csrf"]},
            json={"current": current, "password": new},
        )
        return response.status_code

    assert change(secrets.token_urlsafe(24)) == 403
    assert change(f.web.auth["password"]) == 204
    assert f.http.get("/v1/member/session").json() is None
    f.member = None
    f.member = f.complete(provider)["member"]
    assert f.http.get(ROOT).json()["linked"] == [provider]
    f.post(provider + "/remove", {"password": f.web.auth["password"]}, 400)
    f.post(provider + "/remove", {"password": new})
    assert f.http.get(ROOT).json()["linked"] == []


def test_consent_and_linked_membership(trial, monkeypatch):
    enable(trial)
    f = Flow(trial, monkeypatch, existing=False)
    f.setup("google", "kakao")
    data = account(trial).profile
    pending = f.complete("google")
    f.post(
        "register",
        {
            "ticket": pending["ticket"],
            "consent": "member-social-v1",
            "signup": {**data, "center": None},
        },
        422,
    )
    result = f.post(
        "register",
        {"ticket": pending["ticket"], "consent": "member-social-v1", "signup": data},
        201,
    )
    assert result["state"] == "active"
    f.member = f.complete("google")["member"]
    assert f.member["name"] == data["name"]
    assert f.http.post(ROOT + "/kakao/start").status_code == 403
    grant = f.complete("kakao")
    assert grant["signed_in"]
    f.post(
        "register", {"ticket": grant["ticket"], "consent": "member-social-v1", "signup": data}, 409
    )
    f.member = f.post(
        "connect",
        {"ticket": grant["ticket"], "consent": "member-social-v1", "password": data["password"]},
    )
    assert set(f.http.get(ROOT).json()["linked"]) == {"google", "kakao"}
    f.logout()
    assert f.complete("kakao")["state"] == "active"


@pytest.mark.parametrize("provider", PROVIDERS)
def test_oauth_remembers_cookie_choice_during_first_link_signin_and_unlink(
    trial, monkeypatch, provider
):
    f = Flow(trial, monkeypatch)
    f.setup(provider)

    def persistent():
        return (
            next(
                c
                for c in f.http.cookies.jar
                if c.name == "mvpass_member" and c.domain == trial.slug + ".mvpass.kr"
            ).expires
            is not None
        )

    f.start(provider, {"auto_login": False})
    pending = f.post("complete", {"ticket": f.callback()})
    assert pending["auto_login"] is False
    f.member = f.post(
        "connect", {**f.web.auth, "ticket": pending["ticket"], "consent": "member-social-v1"}
    )
    assert not persistent()
    f.logout()
    for keep in (True, False):
        f.start(provider, {"auto_login": keep})
        f.member = f.post("complete", {"ticket": f.callback()})["member"]
        assert persistent() is keep
        if keep:
            f.logout()
    f.member = f.post(provider + "/remove", {"password": f.web.auth["password"]})
    assert not persistent()
    assert f.http.get("/v1/member/me").status_code == 200


def test_state_issuer_browser_origin_tenant_and_rotation(trial, monkeypatch):
    f = Flow(trial, monkeypatch)
    f.setup("kakao", "google")
    other = "org-" + secrets.token_hex(7)
    other_id = create_admin(other, "owner", secrets.token_urlsafe(21), name="분리 검증")
    enable_providers(other_id, "kakao")
    assert f.http.get(GLOBAL).status_code == 404
    assert f.http.post(ROOT + "/kakao/start", headers={"origin": APEX}).status_code == 403
    f.start("kakao")
    f.callback(400, state=f.state + "a")
    f.provider = "google"
    f.callback(400)
    f.provider = "kakao"
    assert f.callback(error="access_denied") == "cancelled"
    assert f.callback() == "failed" and not f.calls
    f.start("kakao")
    ticket = f.callback()
    visit(trial, other)
    assert f.http.get(ROOT).json()["enabled"] == ["kakao"]
    f.post("google/start", status=403)
    browser = f.http.cookies.get(BROWSER)
    res = f.http.post(
        ROOT + "/complete", json={"ticket": ticket}, headers={"cookie": BROWSER + "=" + browser}
    )
    assert res.status_code == 400
    visit(trial, trial.slug)
    f.update("kakao", enabled=False, keys=False)
    f.post("complete", {"ticket": ticket}, 400)
    f.post("kakao/start", status=403)
    assert f.http.get(ROOT).json()["enabled"] == ["google"]
    f.update("kakao", enabled=False, keys=False, clear=True)
    f.start("google")
    with db() as conn:
        conn.execute("UPDATE fp.member_oauth_flows SET expires_at=0 WHERE org_id=%s", (trial.org,))
    assert f.callback() == "failed"
    f.start("google")
    enable_providers(trial.org)
    assert f.callback() == "failed" and f.calls == 2


def test_operator_only_keys_and_private_data(trial, monkeypatch):
    f = Flow(trial, monkeypatch)
    assert f.http.put(GLOBAL + "/naver", json={"enabled": True, "revision": 0}).status_code == 403
    f.setup("naver")
    grant = f.complete("naver")
    f.member = f.post(
        "connect", {**f.web.auth, "ticket": grant["ticket"], "consent": "member-social-v1"}
    )
    with db() as conn:
        raw = conn.execute(
            "SELECT credentials FROM control.oauth_clients WHERE provider='naver'"
        ).fetchone()[0]
        assert f.secret.encode() not in raw and f.key.encode() not in raw
        row = conn.execute(
            "SELECT subject FROM fp.member_identities WHERE org_id=%s", (trial.org,)
        ).fetchone()
        assert len(row[0]) == 32 and str(f.subject).encode() not in row[0]
    with trial.http.app.state.pool.connection() as conn:
        assert not conn.execute("SELECT 1 FROM member_identities").fetchall()
        bind(conn, trial.org)
        assert conn.execute("SELECT 1 FROM member_identities").fetchall()
        with pytest.raises(psycopg.errors.InsufficientPrivilege), conn.transaction():
            conn.execute("SELECT credentials FROM control.oauth_clients")


def test_untrusted_profile_or_transport(trial, monkeypatch):
    f = Flow(trial, monkeypatch)
    f.setup("naver")
    f.start("naver")
    monkeypatch.setattr(
        oauth_providers,
        "fetch",
        lambda *args, **kwargs: {
            "token_type": "bearer",
            "access_token": f.bearer,
            "email": "a@example.invalid",
        },
    )
    assert f.callback() == "failed"
    f.start("naver")
    monkeypatch.undo()

    class Broken:
        def __init__(self, *args, **kwargs):
            pass

        def request(self, *args, **kwargs):
            raise TimeoutError()

        def close(self):
            pass

    monkeypatch.setattr(oauth_providers, "HTTPSConnection", Broken)
    assert f.callback() == "failed"


def test_guardian_evidence_still_required(trial, monkeypatch):
    enable(trial)
    f = Flow(trial, monkeypatch, existing=False)
    f.setup("kakao")
    data = child(trial).profile
    pending = f.complete("kakao")
    body = {"ticket": pending["ticket"], "signup": data}
    f.post("register", body, 422)
    result = f.post("register", {**body, "consent": "member-social-v1"}, 201)
    assert result == {"state": "pending"}
    f.start("kakao")
    result = f.post("complete", {"ticket": f.callback()}, 403)
    assert "승인" in result["detail"]
    assert f.http.get("/v1/member/session").json() is None


def test_different_accounts_and_browser_reset(trial, monkeypatch):
    f = Flow(trial, monkeypatch)
    f.setup("google")
    verify = f.complete("google")
    f.member = f.post(
        "connect", {**f.web.auth, "ticket": verify["ticket"], "consent": "member-social-v1"}
    )
    f.logout()
    f.subject += 100
    verify = f.complete("google")
    f.post(
        "connect", {**f.web.auth, "ticket": verify["ticket"], "consent": "member-social-v1"}, 409
    )
    assert f.http.get("/v1/member/session").json() is None
    f.subject -= 100
    f.member = f.complete("google")["member"]
    f.update("google", enabled=False, keys=False)
    assert f.http.get("/v1/member/session").json() is None
    f.update("google", enabled=True, keys=False)
    assert f.http.get("/v1/member/session").json() is None
    f.member = None
    f.update("google")
    f.start("google")
    f.update("google")
    assert f.callback() == "failed"
