"""Synthetic identities only. No codes, personal details or passwords are logged."""

import secrets
from concurrent.futures import ThreadPoolExecutor

from facepass import member_codes
from facepass.security import epoch
from tests.test_applications import application, resource
from tests.test_forms import QUESTIONS
from tests.test_rental_rules import configure, policy


def options(t, opened=True, intake=True):
    t.admin("PUT", "/members/" + t.site, {"signup_open": opened, "member_intake": intake})


class Browser:
    def __init__(self, t, login="reader"):
        self.t = t
        self.headers = {"x-organization": t.slug, "x-csrf": ""}
        self.auth = {"login": login, "password": secrets.token_urlsafe(24)}
        self.profile = {
            **self.auth,
            "name": "가상 신청자",
            "site_id": t.site,
            "consent": "web-members-v1",
        }

    def send(self, method, path, data=None, expect=200, headers=None):
        r = self.t.http.request(
            method, "/v1/member/" + path, json=data, headers={**self.headers, **(headers or {})}
        )
        assert r.status_code == expect, (
            method,
            path,
            r.status_code,
            r.json().get("detail") if r.content and not r.is_success else "",
        )
        return r.json() if r.content else None

    def signup(self):
        self.send("POST", "signup", self.profile, 201)
        return next(
            a
            for a in self.t.admin("GET", "/members/" + self.t.site)["items"]
            if a["login"] == self.auth["login"]
        )["id"]

    def approve(self, ref):
        self.path = f"/members/{self.t.site}/{ref}"
        self.person = self.t.admin(
            "POST",
            self.path + "/approve",
            {"employee_no": self.auth["login"], "affiliation": "정기 회원", "ends": epoch() + 3600},
        )["id"]

    def login(self):
        self.headers["x-csrf"] = self.send("POST", "login", self.auth)["csrf"]

    def active(self):
        options(self.t)
        self.approve(self.signup())
        self.login()
        return self


def codes(monkeypatch):
    real = member_codes.matrix
    raw = []

    def collect(value):
        raw.append(value)
        return real(value)

    monkeypatch.setattr(member_codes, "matrix", collect)
    return raw


def test_home_matches_signup_and_available_services(trial):
    web = Browser(trial)

    def home():
        res = trial.http.get("/v1/tenant/home", headers=web.headers)
        assert res.status_code == 200
        return res.json()

    before = home()
    assert before["signup"] is False and "qr" in before["services"]
    options(trial, True, False)
    assert home()["signup"] and "room" not in home()["services"]
    options(trial, False, True)
    assert not home()["signup"] and "room" in home()["services"]


def test_membership_approval_and_custom_fields(trial):
    t = trial
    web = Browser(t)
    assert web.send("GET", "signup") == []
    web.send("POST", "signup", web.profile, 404)
    options(t)
    assert web.send("GET", "signup")[0]["id"] == t.site
    t.admin("PUT", f"/forms/{t.site}/signup", {"revision": 0, "fields": QUESTIONS})
    form = web.send("GET", "signup/" + t.site)
    assert form["revision"] == 1
    web.send("POST", "signup", web.profile, 409)
    web.profile["form"] = {"revision": 1}
    web.send("POST", "signup", web.profile, 422)
    web.profile["form"]["answers"] = {"f_age": "중등"}
    web.send("POST", "signup", web.profile, 403, {"origin": "https://another.invalid"})
    ref = web.signup()
    web.send("POST", "signup", web.profile, 409)
    web.send("POST", "login", web.auth, 403)
    review = t.admin("POST", f"/members/{t.site}/{ref}/review")
    assert review["answers"][0]["value"] == "중등" and "password" not in review
    web.approve(ref)
    t.admin("POST", web.path + "/review", status=404)
    web.login()
    assert web.send("GET", "me")["qr"]
    web.send("POST", "qr", expect=403, headers={"x-csrf": "bad"})
    web.send("GET", "me", expect=404, headers={"x-organization": "another"})
    assert t.admin("GET", "/members/" + t.site)["total"] == 0
    assert t.admin("GET", "/members/" + t.site + "?pending=false")["total"] == 1
    t.admin("DELETE", web.path + "?pending=true", status=404)
    t.admin("DELETE", web.path + "?pending=false", status=204)
    web.send("GET", "me", expect=401)
    web.send("POST", "login", web.auth, 401)
    assert t.admin("GET", "/people")["total"] == 2


def test_qr_reissue_wrong_site_replay_and_logout(trial, monkeypatch):
    t = trial
    raw = codes(monkeypatch)
    web = Browser(t).active()
    dev, _ = t.pair(t.site, "ios", "attendance")
    other = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    wrong, _ = t.pair(other, "android", "attendance")
    for _ in range(2):
        qr = web.send("POST", "qr")
        assert qr["seconds"] == 60 and len(qr["matrix"]) == len(qr["matrix"][0])
    assert dev.post("member-qr", {"code": raw[0]})["action"] == "invalid"
    active = {"code": raw[1]}
    t.device.post("member-qr", active, 403)
    assert wrong.post("member-qr", active)["action"] == "invalid"
    assert web.send("GET", "qr")["state"] == "waiting"
    another, _ = t.pair(t.site, "android", "attendance")
    with ThreadPoolExecutor(max_workers=2) as pool:
        out = list(pool.map(lambda d: d.post("member-qr", active)["action"], [dev, another]))
    assert sorted(out) == ["attended", "invalid"]
    state = web.send("GET", "qr")
    assert state["state"] == "attended" and state["id"] == qr["id"]
    web.send("POST", "qr")
    assert dev.post("member-qr", {"code": raw[-1]})["action"] == "already_attended"
    visits = t.admin("GET", "/visits")
    assert visits["total"] == 1 and visits["items"][0]["method"] == "qr"
    web.send("POST", "qr")
    web.send("POST", "logout", expect=204)
    assert dev.post("member-qr", {"code": raw[-1]})["action"] == "invalid"
    web.send("GET", "me", expect=401)


def test_member_revocation_and_expiry(trial, monkeypatch):
    t = trial
    raw = codes(monkeypatch)
    web = Browser(t).active()
    d, _ = t.pair(t.site, "ipados", "attendance")
    web.send("POST", "qr")
    with monkeypatch.context() as patch:
        patch.setattr(member_codes, "epoch", lambda: epoch() + 60)
        assert web.send("GET", "qr")["state"] == "expired"
        assert d.post("member-qr", {"code": raw[-1]})["action"] == "invalid"
    web.send("DELETE", "qr", expect=204)
    assert d.post("member-qr", {"code": raw[-1]})["action"] == "invalid"
    web.send("POST", "qr")
    for enabled in (False, True):
        t.admin(
            "PUT",
            f"/people/{web.person}/sites/{t.site}",
            {**t.permission, "service_only": True, "enabled": enabled},
            204,
        )
    web.send("GET", "me", expect=401)
    assert d.post("member-qr", {"code": raw[-1]})["action"] == "invalid"


def test_verified_member_loans_and_private_history(trial):
    t = trial
    a = Browser(t).active()
    mic = resource(t, "item", 3, "마이크")
    configure(t, mic, policy(members_only=True))
    assert a.send("GET", "catalog")["resources"][0]["rental"]["members_only"]
    draft = application(t, "item", mic)
    for k in ("site_id", "starts", "ends"):
        draft.pop(k)
    draft["rental"] = {"revision": 1}
    doc = a.send("POST", "applications", draft, 201)
    assert doc == a.send("POST", "applications", draft, 201)
    assert a.send("GET", "applications")["items"] == [doc]
    assert a.send("GET", "applications?group=open&kind=item&search=마이크")["items"] == [doc]
    assert a.send("GET", "applications?group=past")["total"] == 0
    assert a.send("GET", "applications?kind=room")["total"] == 0
    assert a.send("GET", "applications?search=%25")["total"] == 0
    a.send("GET", "applications?group=other", expect=422)
    path = f"applications/{doc['id']}/cancel"
    b = Browser(t, "second").active()
    assert b.send("GET", "applications")["items"] == []
    assert b.send("GET", "applications?group=open&kind=item&search=마이크")["total"] == 0
    b.send("POST", path, expect=404)
    a.login()
    options(t, False, False)
    a.send("GET", "catalog", expect=403)
    summary = a.send("GET", "session")
    assert summary["kinds"] == [] and "item" in summary["history_kinds"]
    assert a.send("GET", "applications?group=open&kind=item")["items"] == [doc]
    assert a.send("POST", path)["state"] == "canceled"
    assert a.send("GET", "applications?group=canceled&search=마이")["total"] == 1
    assert a.send("GET", "applications?group=open")["total"] == 0
    t.admin("DELETE", "/people/" + a.person, status=204)
    a.send("GET", "me", expect=401)


def test_link_existing_member_and_tenant_separation(trial):
    from facepass.manage import create_admin

    t = trial
    options(t)
    account = Browser(t)
    account.profile["name"] = "시험 직원"
    ref = account.signup()
    path = f"/members/{t.site}/{ref}/approve"
    draft = {"employee_no": "TEST01", "ends": 0, "existing": True}
    t.admin("POST", path, {**draft, "employee_no": "NOT-FOUND"}, 409)
    assert t.admin("POST", path, draft)["id"] == t.person
    assert t.admin("GET", "/people")["total"] == 1
    account.login()
    assert account.send("GET", "session")["name"] == "시험 직원"
    slug = "tenant-" + secrets.token_hex(8)
    create_admin(slug, "owner", secrets.token_urlsafe(24), name="별도 기관")
    account.send("GET", "me", expect=401, headers={"x-organization": slug})
    account.send("GET", "applications", expect=401, headers={"x-organization": slug})
    first = account.send("POST", "qr")
    second = account.send("POST", "qr")
    account.send("DELETE", "qr?code_id=" + first["id"], expect=204)
    assert account.send("GET", "qr")["id"] == second["id"]
    account.send("DELETE", "qr?code_id=" + second["id"], expect=204)
    assert account.send("GET", "qr")["state"] == "expired"
    t.admin("DELETE", f"/members/{t.site}/{ref}?pending=false", status=204)
    assert account.send("GET", "session") is None
