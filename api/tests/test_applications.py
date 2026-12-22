"""No real applicant or biometric data. All credentials are generated for this run."""

import secrets
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

from facepass import applications
from facepass.db import bind
from facepass.manage import create_admin
from facepass.security import epoch
from tests.support import ADMIN, Trial


def resource(t, kind="room", units=6, name="연습실", site=None):
    body = {"site_id": site or t.site, "kind": kind, "units": units, "name": name}
    return t.admin("POST", "/resources", body, 201)["id"]


def portal(t, site=None, enabled=True):
    return t.admin("PUT", "/portals/" + (site or t.site), {"enabled": enabled})["key"]


def application(t, kind="visitor", asset=None, qty=1, starts=None, ends=None):
    now = epoch()
    contact = {"name": "가상 신청자", "affiliation": "시험 조직", "phone": "01000000000"}
    if kind == "visitor":
        contact.update(host="시험 담당자", purpose="회의")
    return {
        "nonce": secrets.token_hex(32),
        "site_id": t.site,
        "kind": kind,
        "resource_id": asset,
        "quantity": qty,
        "starts": starts or now - 1,
        "ends": ends or now + 3600,
        "contact": contact,
        "consent": applications.VERSION,
    }


def submit(t, data, code=201):
    response = t.admin("POST", "/applications", data, code)
    return response["id"] if code == 201 else None


def action(t, ref, verb, code=200):
    return t.admin("POST", f"/applications/{t.site}/{ref}/action", {"action": verb}, code)


def apply(t, op, form, code=200):
    r = t.http.post("/v1/apply/" + op, json=form)
    assert r.status_code == code, (op, r.status_code, r.json().get("detail"))
    return r.json()


def public_form(t, key, kind="visitor", asset=None):
    data = application(t, kind, asset)
    data.pop("site_id")
    return {**data, "key": key}


def test_portal_consent_idempotency_and_receipt_principle(trial):
    t = trial
    before = t.admin("GET", "/people")["total"]
    assert t.admin("GET", "/portals/" + t.site) == {
        "enabled": False,
        "key": None,
        "listed": False,
        "kiosk_enabled": False,
    }
    asset = resource(t)
    key = portal(t)
    assert t.admin("GET", "/portals/" + t.site)["key"] == key
    rooms = apply(t, "catalog", {"key": key})
    assert rooms["resources"] == [
        {"kind": "room", "id": asset, "name": "연습실", "units": 6, "photo": None}
    ]
    assert rooms["retention_days"] == 30 and "key_id" not in rooms
    data = public_form(t, key)
    invalid = {**data, "consent": "unknown"}
    apply(t, "submit", invalid, 422)
    apply(t, "submit", {**data, "contact": {**data["contact"], "photo": "not permitted"}}, 422)
    apply(t, "submit", {**data, "contact": {**data["contact"], "host": ""}}, 422)
    apply(t, "submit", {**data, "resource_id": asset}, 422)
    apply(t, "submit", {**data, "ends": epoch() - 60}, 422)
    assert (
        t.http.post(
            "/v1/apply/submit", headers={"origin": "https://wrong.invalid"}, json=data
        ).status_code
        == 403
    )
    with ThreadPoolExecutor(max_workers=2) as pool:
        one, two = list(pool.map(lambda _: apply(t, "submit", data, 201), range(2)))
    assert one == two and one["state"] == "pending"
    assert "phone" not in one and "name" not in one
    receipt = {"key": key, "nonce": data["nonce"]}
    assert apply(t, "receipt", receipt) == one
    apply(t, "receipt", {**receipt, "nonce": secrets.token_hex(32)}, 404)
    apply(t, "submit", {**data, "ends": data["ends"] + 1}, 409)
    assert t.admin("GET", "/applications")["total"] == 1
    assert action(t, one["id"], "approve")["state"] == "approved"
    assert apply(t, "receipt", receipt)["state"] == "approved"
    for _ in range(2):
        assert apply(t, "cancel", receipt)["state"] == "canceled"
    assert t.admin("GET", "/applications")["items"][0]["name"] is None
    action(t, one["id"], "start", 409)
    assert t.admin("GET", "/people")["total"] == before
    new = portal(t)
    assert new != key
    apply(t, "catalog", {"key": key}, 404)
    apply(t, "submit", data, 404)
    assert portal(t, enabled=False) is None
    apply(t, "catalog", {"key": new}, 404)


def test_room_competing_approvals_and_adjacent_times(trial):
    t = trial
    room = resource(t)
    now = epoch()
    submit(t, application(t, "room", room, 7), 409)
    submit(t, application(t, "item", room), 409)
    refs = [submit(t, application(t, "room", room, 4, now, now + 7200)) for _ in range(2)]

    def race(ref):
        return t.http.post(
            f"{ADMIN}/applications/{t.site}/{ref}/action", json={"action": "approve"}
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(pool.map(race, refs))
    assert sorted(codes) == [200, 409]
    winner = refs[codes.index(200)]
    action(t, refs[codes.index(409)], "decline")
    submit(t, application(t, "room", room, 2, now + 3600, now + 7800), 409)
    next_ref = submit(t, application(t, "room", room, 2, now + 7200, now + 10800))
    action(t, next_ref, "approve")
    action(t, next_ref, "start", 409)
    assert action(t, winner, "start")["started_at"] >= now
    action(t, winner, "cancel", 409)
    assert action(t, winner, "finish")["state"] == "completed"
    action(t, winner, "finish", 409)
    data = t.admin(
        "GET", f"/applications?kind=room&state=approved&starts={now + 7200}&ends={now + 10800}"
    )
    assert data["total"] == 1 and data["items"][0]["id"] == next_ref


def test_loans_cannot_exceed_stock_or_be_returned_twice(trial, monkeypatch):
    t = trial
    pen = resource(t, "item", 3, "마이크")
    now = epoch()
    r = submit(t, application(t, "item", pen, 2, now - 20, now + 300))
    before = submit(t, application(t, "item", pen, 1, now - 20, now + 100))
    after = submit(t, application(t, "item", pen, 1, now + 100, now + 300))
    # The adjacent one-unit loans never overlap each other.
    for ref in (before, after, r):
        action(t, ref, "approve")
    action(t, r, "start")
    assert t.admin("GET", "/resources")[0]["in_use"] == 2
    edit = {"site_id": t.site, "kind": "item", "name": "마이크", "units": 1}
    t.admin("PUT", "/resources/" + pen, edit, 409)
    submit(t, application(t, "item", pen), 409)
    action(t, before, "cancel")
    action(t, after, "cancel")
    monkeypatch.setattr(applications, "epoch", lambda: now + 600)
    assert t.admin("GET", "/application-counts")[0]["overdue"] == 1
    submit(t, application(t, "item", pen, 2, now + 600, now + 790), 409)
    assert action(t, r, "finish")["finished_at"] == now + 600
    action(t, r, "finish", 409)
    assert t.admin("GET", "/resources")[0]["in_use"] == 0
    t.admin("PUT", "/resources/" + pen, edit)
    t.admin("PUT", "/resources/" + pen, {**edit, "enabled": False})
    assert apply(t, "catalog", {"key": portal(t)})["resources"] == []
    submit(t, application(t, "item", pen, 1, now + 600, now + 790), 409)


def test_isolation_hidden_fields_and_revocation(trial):
    t = trial
    other = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    camera = resource(t, "item", 1, "촬영 장비", other)
    public_key = portal(t)
    private_key = portal(t, other)
    apply(t, "submit", public_form(t, public_key, "item", camera), 404)
    data = public_form(t, private_key, "visitor")
    ref = apply(t, "submit", data, 201)["id"]
    path = f"/applications/{other}/{ref}"
    body = t.admin("GET", "/applications")["items"][0]
    assert body["name"] == data["contact"]["name"] and not (
        {"contact_box", "phone", "host", "nonce", "receipt_hash"} & body.keys()
    )
    assert t.admin("POST", path + "/contact") == data["contact"]
    raw = t.http.get(ADMIN + "/audit").text
    assert (
        "application.contact" in raw
        and data["contact"]["phone"] not in raw
        and private_key not in raw
    )
    with t.http.app.state.pool.connection() as db:
        bind(db, UUID(t.org), UUID(other))
        row = db.execute(
            "SELECT contact_box FROM applications WHERE org_id=%s AND id=%s", (t.org, ref)
        ).fetchone()
        assert data["contact"]["phone"].encode() not in row["contact_box"]
        assert data["contact"]["name"].encode() not in row["contact_box"]
        bind(db, UUID(t.org), UUID(t.site))
        assert not db.execute("SELECT id FROM applications WHERE id=%s", (ref,)).fetchone()
    password = secrets.token_urlsafe(20)
    create_admin(t.slug, "limited", password, "manager", UUID(t.site))
    t.login("limited", password)
    assert t.admin("GET", "/resources") == []
    assert t.admin("GET", "/applications")["items"] == []
    t.admin("GET", "/applications?site_id=" + other, status=403)
    t.admin("POST", path + "/action", {"action": "approve"}, 403)
    t.admin("POST", path + "/contact", status=403)
    t.admin("GET", "/portals/" + other, status=403)
    create_admin(t.slug, "reader", password, "auditor", UUID(other))
    t.login("reader", password)
    assert t.admin("GET", "/portals/" + other)["key"] is None
    assert t.admin("GET", "/applications")["items"][0]["name"] is None
    t.admin("POST", path + "/contact", status=403)
    t.admin("POST", path + "/action", {"action": "approve"}, 403)
    t.login()
    t.admin("DELETE", "/sites/" + other, status=409)
    t.admin("PUT", "/sites/" + other, {"name": "별관", "enabled": False})
    apply(t, "catalog", {"key": private_key}, 404)
    t.admin("POST", path + "/action", {"action": "approve"}, 409)
    t.admin("PUT", "/sites/" + other, {"name": "별관", "enabled": True})
    apply(t, "catalog", {"key": private_key}, 404)
    t.admin("POST", path + "/action", {"action": "decline"})
    t.admin("POST", path + "/contact", status=404)
    t.admin("DELETE", "/sites/" + other, status=204)


def test_visitor_check_in_checkout_expiry_and_contact_erasure(trial, monkeypatch):
    t = trial
    now = epoch()
    ref = submit(t, application(t))
    pending = submit(t, application(t))
    action(t, ref, "start", 409)
    action(t, ref, "approve")
    action(t, ref, "finish", 409)
    assert action(t, ref, "start")["state"] == "in_use"
    counts = t.admin("GET", "/application-counts")
    assert counts == [{"kind": "visitor", "pending": 1, "approved": 0, "active": 1, "overdue": 0}]
    action(t, ref, "start", 409)
    assert action(t, ref, "finish")["finished_at"] >= now
    assert t.admin("GET", "/visits")["total"] == 0
    monkeypatch.setattr(applications, "epoch", lambda: now + 32 * 86400)
    action(t, pending, "approve", 409)
    assert t.admin("GET", "/applications?state=expired")["total"] == 1
    assert t.admin("GET", "/applications?state=pending")["total"] == 0
    t.admin("POST", f"/applications/{t.site}/{ref}/contact", status=404)
    with t.http.app.state.pool.connection() as db:
        org = UUID(t.org)
        bind(db, org)
        assert applications.clear_expired(db, org, apply=False, limit=5) == 2
        assert applications.clear_expired(db, org, apply=True, limit=1) == 1
        assert applications.clear_expired(db, org, apply=True, limit=5) == 1
        assert applications.clear_expired(db, org, apply=False, limit=5) == 0
    assert t.admin("GET", "/applications")["total"] == 2


def test_concurrent_last_item_and_cross_org(trial):
    t = trial
    asset = resource(t, "item", 1, "빔프로젝터")
    key = portal(t)
    form = public_form(t, key, "item", asset)
    ref = apply(t, "submit", form, 201)["id"]
    ref2 = submit(t, application(t, "item", asset))

    def race(value):
        return t.http.post(
            f"{ADMIN}/applications/{t.site}/{value}/action", json={"action": "approve"}
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(race, [ref, ref2])) == [200, 409]
    another = Trial(t.http, t.cfg, t.authority)
    assert another.admin("GET", "/applications")["total"] == 0
    assert another.admin("GET", "/resources") == []
    another.admin("POST", f"/applications/{t.site}/{ref}/contact", status=404)
    another.admin("GET", "/portals/" + t.site, status=404)
    other_key = portal(another)
    apply(another, "receipt", {"key": other_key, "nonce": form["nonce"]}, 404)
    apply(another, "catalog", {"key": other_key[:66] + key[66:]}, 404)


def test_resource_pause_archive_restore_and_picture(trial):
    t = trial
    base = {"site_id": t.site, "kind": "item", "name": "무선 마이크", "units": 8}
    t.admin("POST", "/resources", {**base, "photo": "https://example.org/photo"}, 422)
    ref = t.admin("POST", "/resources", {**base, "photo": "wireless-mic"}, 201)["id"]
    key = portal(t)
    path = "/resources/" + ref

    def status(verb, code=200):
        t.admin("PUT", path + "/status", {"action": verb, "site_id": t.site}, code)

    assert apply(t, "catalog", {"key": key})["resources"][0]["photo"] == "wireless-mic"
    entry = submit(t, application(t, "item", ref))
    status("archive", 409)
    status("pause")
    assert apply(t, "catalog", {"key": key})["resources"] == []
    submit(t, application(t, "item", ref), 409)
    for op in ("approve", "start", "finish"):
        action(t, entry, op)
    status("archive")
    status("resume", 409)
    assert t.admin("GET", "/resources") == []
    assert t.admin("GET", "/resources?include_archived=true")[0]["archived"]
    t.admin("PUT", path, base, 409)
    status("restore")
    assert not t.admin("GET", "/resources")[0]["enabled"]
    status("resume")
    t.admin("PUT", path, {**base, "name": "무선 마이크 2"})
    assert apply(t, "catalog", {"key": key})["resources"][0]["photo"] == "wireless-mic"
    assert t.admin("GET", "/applications")["items"][0]["resource_name"] == "무선 마이크"
    t.admin("PUT", path, {**base, "photo": None})
    assert apply(t, "catalog", {"key": key})["resources"][0]["photo"] is None


def test_only_listed_portals_are_public(trial):
    t = trial
    headers = {"x-organization": t.slug}
    path = "/portals/" + t.site + "/listing"

    def listing():
        return t.http.get("/v1/tenant/home", headers=headers).json()["sites"]

    t.admin("PUT", path, {"enabled": True}, 409)
    key = portal(t)
    assert not listing()
    assert t.admin("PUT", path, {"enabled": True})["listed"]
    assert [site["key"] for site in listing()] == [key]
    assert not t.admin("PUT", path, {"enabled": False})["listed"]
    assert not listing()
    assert apply(t, "catalog", {"key": key})
    t.admin("PUT", path, {"enabled": True})
    portal(t)
    assert not listing()
    assert t.http.get("/v1/tenant/home").status_code == 404
