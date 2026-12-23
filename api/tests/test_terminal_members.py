from facepass import terminal_members
from facepass.security import epoch
from tests.support import SYNC
from tests.test_applications import resource
from tests.test_rental_rules import configure, loan, policy
from tests.test_web_members import Browser, codes


def test_credential_attendance_and_issuer(trial, monkeypatch):
    t = trial
    web = Browser(t).active()
    d, _ = t.pair(t.site, "android", "attendance")
    another = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    other, _ = t.pair(another, "ios", "attendance")
    assert other.post("member-login", web.auth)["action"] == "invalid"
    t.device.post("member-login", web.auth, 403)
    assert d.post("sync", SYNC)["services"]["login"]
    d.post("member-login", {**web.auth, "intent": "service"}, 403)
    answer = d.post("member-login", web.auth)
    assert answer["action"] == "attended" and "grant" not in answer
    assert d.post("member-login", web.auth)["action"] == "already_attended"
    assert t.admin("GET", "/visits")["items"][0]["method"] == "kiosk_login"
    raw = codes(monkeypatch)
    web.send("POST", "qr")
    assert d.post("member-qr", {"code": raw[0]})["action"] == "already_attended"
    assert t.admin("GET", "/visits")["total"] == 1


def test_terminal_limits_and_site_scope(trial):
    t = trial
    d, _ = t.pair(t.site, "ios", "attendance")
    account = Browser(t).active()
    for _ in range(8):
        response = d.post("member-login", {**account.auth, "password": "invalid"})
        assert response["action"] == "invalid" and "name" not in response
    assert d.post("member-login", account.auth)["action"] == "limited"
    account.login()
    assert t.admin("GET", "/visits")["total"] == 0


def test_verified_application_timeout_replacement_and_end(trial, monkeypatch):
    t = trial
    web = Browser(t).active()
    d, _ = t.pair(t.site, "ipados", "attendance")
    second, _ = t.pair(t.site, "android", "attendance")
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    item = resource(t, "item", 1, "회원 물품")
    configure(t, item, policy(members_only=True))
    draft = loan(t, "", item)
    draft.pop("key")
    args = {"kind": "item", "submission": draft}
    login = {**web.auth, "intent": "service"}
    assert d.post("apply", args)["action"] == "rejected"
    first = d.post("member-login", login)
    assert first["issued_at"] < first["expires_at"] <= first["issued_at"] + terminal_members.WINDOW
    g = first["grant"]
    second.post("apply", {**args, "grant": g}, 403)
    with monkeypatch.context() as m:
        m.setattr(terminal_members, "epoch", lambda: epoch() + terminal_members.WINDOW)
        d.post("apply", {**args, "grant": g}, 403)
    replaced = d.post("member-login", login)["grant"]
    d.post("apply", {**args, "grant": g}, 403)
    assert d.post("member-end", {"grant": replaced})["action"] == "cleared"
    d.post("apply", {**args, "grant": replaced}, 403)
    raw = codes(monkeypatch)
    web.send("POST", "qr")
    verified = d.post("member-qr", {"code": raw[-1], "intent": "service"})
    assert verified["action"] == "verified" and web.send("GET", "qr")["state"] == "verified"
    assert (
        verified["issued_at"]
        < verified["expires_at"]
        <= verified["issued_at"] + verified["seconds"]
    )
    # A late callback from a previous visit cannot close the next visitor’s grant.
    assert d.post("member-end", {"grant": g})["action"] == "cleared"
    ready = {**args, "grant": verified["grant"]}
    response = d.post("apply", ready)
    assert response["action"] == "submitted"
    d.post("apply", ready, 403)
    assert web.send("GET", "applications")["items"][0]["id"] == response["receipt"]["id"]
    assert t.admin("GET", "/visits")["total"] == 0


def test_standby_is_not_a_fault_or_a_camera_lease(trial):
    t = trial
    d, _ = t.pair(t.site, "android", "attendance")
    standby = {**SYNC, "health": "standby"}
    initial = d.post("sync", standby)
    assert initial["action"] == "pending" and not initial["services"]["face"]
    assert initial["services"]["login"]
    assert t.admin("GET", "/dashboard")["errors"] == 0

    t.authorize()
    t.admin("POST", "/devices/" + d.id + "/integrity", t.integrity(d))
    for health in ("camera", "thermal", "memory", "standby"):
        status = d.post("sync", {**SYNC, "health": health})
        assert status["action"] == "pending"
        assert not {"lease_until", "model", "people", "offline_until"}.intersection(status)
        if health == "standby":
            assert status["services"]["face_status"] == "ready"
        assert t.admin("GET", "/dashboard")["errors"] == int(health != "standby")
    assert d.post("sync", SYNC)["action"] == "ready"
    assert t.admin("GET", "/dashboard")["errors"] == 0
    assert d.post("sync", standby)["action"] == "pending"
    assert t.admin("GET", "/dashboard")["errors"] == 0


def test_camera_permissions_do_not_govern_member_access(trial):
    t = trial
    d, _ = t.pair(t.site, "android", "attendance")
    account = Browser(t).active()
    missing = {**SYNC, "health": "camera"}
    info = d.post("sync", missing)
    assert info["action"] == "pending" and not info["services"]["face"]
    assert (
        info["services"]["login"] and d.post("member-login", account.auth)["action"] == "attended"
    )
    t.authorize()
    t.admin("POST", "/devices/" + d.id + "/integrity", t.integrity(d))
    empty = d.post("sync", missing)
    assert empty["services"]["face"] and empty["action"] == "pending" and "people" not in empty
    assert empty["services"]["face_status"] == "ready"
    assert d.post("sync", SYNC)["action"] == "ready"
    t.admin("POST", "/devices/" + d.id + "/command", {"command": "block"})
    assert "services" not in d.post("sync", SYNC)
    d.post("member-login", account.auth, 403)


def test_grant_cannot_survive_reactivation(trial):
    t = trial
    d, _ = t.pair(t.site, "ios", "attendance")
    member = Browser(t).active()
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    item = resource(t, "item", 2, "회원 전용")
    configure(t, item, policy(members_only=True))
    args = loan(t, "", item)
    args.pop("key")
    account = {**member.auth, "intent": "service"}
    grant = d.post("member-login", account)["grant"]
    for enabled in (False, True):
        t.admin(
            "PUT",
            f"/people/{member.person}/sites/{t.site}",
            {**t.permission, "service_only": True, "enabled": enabled},
            204,
        )
        if not enabled:
            assert d.post("member-login", member.auth)["action"] == "invalid"
    data = {"kind": "item", "submission": args, "grant": grant}
    d.post("apply", data, 403)
    data["grant"] = d.post("member-login", account)["grant"]
    for enabled in (False, True):
        t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": enabled})
    d.post("apply", data, 403)
    assert t.admin("GET", "/visits")["total"] == 0
