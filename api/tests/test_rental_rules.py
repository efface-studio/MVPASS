import secrets
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID, uuid4

from facepass import applications, rentals
from facepass.db import bind
from facepass.security import epoch
from tests.test_applications import action, application, apply, portal, public_form, resource
from tests.test_local_attendance import paired


def policy(**changes):
    return {
        "max_quantity": 1,
        "duration_minutes": 60,
        "pickup_minutes": 10,
        "pickup": "1층 안내 데스크",
        "return_place": "반납함",
        "members_only": False,
        "self_service": False,
        "linked_ids": [],
        **changes,
    }


def configure(t, ref, settings, revision=0, code=200):
    return t.admin(
        "PUT", f"/rental-rules/{t.site}/{ref}", {"revision": revision, "settings": settings}, code
    )


def loan(t, key, ref, linked=None, revision=1, quantity=1):
    draft = public_form(t, key, "item", ref)
    draft.pop("starts")
    draft.pop("ends")
    return {**draft, "quantity": quantity, "rental": {"revision": revision, "linked_id": linked}}


def at(monkeypatch, now):
    monkeypatch.setattr(applications, "epoch", lambda: now)
    monkeypatch.setattr(rentals, "epoch", lambda: now)


def test_limit_pickup_and_snapshot(trial, monkeypatch):
    t = trial
    now = epoch()
    at(monkeypatch, now)
    primary = resource(t, "item", 3, "마이크")
    companion = resource(t, "item", 1, "스탠드")
    key = portal(t)
    configure(t, companion, policy(self_service=True))
    result = configure(t, primary, policy(linked_ids=[companion], max_quantity=2))
    assert result["revision"] == 1
    configure(t, primary, None, code=409)
    apply(t, "submit", public_form(t, key, "item", primary), 409)
    apply(t, "submit", loan(t, key, primary, quantity=3), 409)
    apply(t, "submit", loan(t, key, primary, revision=2), 409)
    draft = loan(t, key, primary, companion, quantity=2)
    row = apply(t, "submit", draft, 201)
    assert row == apply(t, "submit", draft, 201)
    assert (
        row["state"] == "approved"
        and row["pickup_until"] == now + 600
        and row["rental"]["linked_name"] == "스탠드"
    )
    apply(t, "submit", loan(t, key, companion), 409)
    configure(
        t, primary, policy(duration_minutes=30, pickup_minutes=3, self_service=True), revision=1
    )
    at(monkeypatch, now + 599)
    live = action(t, row["id"], "start")
    assert live["ends"] == now + 599 + 3600
    assert live["rental"]["duration_minutes"] == 60
    assert t.admin("GET", "/applications?resource_id=" + companion)["total"] == 1
    assert {a["name"]: a["in_use"] for a in t.admin("GET", "/resources")} == {
        "마이크": 2,
        "스탠드": 1,
    }
    t.admin("PUT", f"/resources/{companion}/status", {"site_id": t.site, "action": "archive"}, 409)
    at(monkeypatch, live["ends"] + 300)
    apply(t, "submit", loan(t, key, companion), 409)
    action(t, row["id"], "finish")
    assert all(a["in_use"] == 0 for a in t.admin("GET", "/resources"))
    direct = apply(t, "submit", loan(t, key, primary, revision=2), 201)
    assert direct["state"] == "in_use" and direct["pickup_until"] is None
    assert direct["ends"] - direct["started_at"] == 1800
    apply(t, "cancel", {"key": key, "nonce": draft["nonce"]}, 409)


def test_expiry_auto_release_at_deadline(trial, monkeypatch):
    t = trial
    now = epoch()
    at(monkeypatch, now)
    key = portal(t)
    ref = resource(t, "item", 1)
    configure(t, ref, policy())
    draft = loan(t, key, ref)
    row = apply(t, "submit", draft, 201)
    at(monkeypatch, now + 599)
    apply(t, "submit", loan(t, key, ref), 409)
    at(monkeypatch, now + 600)
    assert apply(t, "receipt", {"key": key, "nonce": draft["nonce"]})["state"] == "expired"
    assert t.admin("GET", "/application-counts")[0]["approved"] == 0
    assert t.admin("GET", "/applications?state=approved")["total"] == 0
    assert t.admin("GET", "/applications?state=expired")["total"] == 1
    assert apply(t, "catalog", {"key": key})["resources"][0]["rental"]["available"] == 1
    action(t, row["id"], "start", 409)
    assert apply(t, "submit", loan(t, key, ref), 201)["state"] == "approved"


def test_pair_atomicity_and_guest_exclusion(trial):
    t = trial
    key = portal(t)
    a = resource(t, "item", 1, "카메라")
    b = resource(t, "item", 1, "삼각대")
    c = resource(t, "item", 1, "조명")
    configure(t, a, policy(linked_ids=[b], self_service=True))
    configure(t, b, policy(linked_ids=[a], self_service=True))
    configure(t, c, policy(members_only=True))
    apply(t, "submit", loan(t, key, a, a), 422)
    apply(t, "submit", loan(t, key, a, c), 409)
    apply(t, "submit", loan(t, key, c), 409)
    apply(t, "submit", {**loan(t, key, c), "member": str(uuid4())}, 422)

    def reserve(pair):
        return t.http.post("/v1/apply/submit", json=loan(t, key, *pair))

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(reserve, [(a, b), (b, a)]))
    assert sorted(r.status_code for r in results) == [201, 409]
    first = next(r.json() for r in results if r.status_code == 201)
    assert first["state"] == "in_use" and t.admin("GET", "/applications")["total"] == 1
    action(t, first["id"], "finish")
    configure(t, a, policy(linked_ids=[c]), 1)
    apply(t, "submit", loan(t, key, a, c, 2), 409)
    d = paired(t)
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    draft = loan(t, key, c)
    draft.pop("key")
    assert d.post("apply", {"kind": "item", "submission": draft})["action"] == "rejected"
    draft = loan(t, key, b)
    draft.pop("key")
    assert d.post("apply", {"kind": "item", "submission": draft})["receipt"]["state"] == "in_use"
    configure(t, a, policy(linked_ids=[b]), 2)
    apply(t, "submit", loan(t, key, a, b, 3), 409)
    assert apply(t, "submit", loan(t, key, a, revision=3), 201)["state"] == "approved"


def test_inactive_companions_are_private(trial):
    t = trial
    key = portal(t)
    a = resource(t, "item", 1, "카메라")
    b = resource(t, "item", 1, "삼각대")
    configure(t, a, policy(linked_ids=[b]))
    assert any(
        r.get("rental", {}).get("linked_ids") == [b]
        for r in apply(t, "catalog", {"key": key})["resources"]
    )
    t.admin(
        "PUT",
        "/resources/" + b,
        {"site_id": t.site, "kind": "item", "name": "삼각대", "units": 1, "enabled": False},
    )
    assert apply(t, "catalog", {"key": key})["resources"][0]["rental"]["linked_ids"] == []
    apply(t, "submit", loan(t, key, a, b), 409)


def test_policy_scopes_and_legacy_bookings(trial):
    t = trial
    key = portal(t)
    a = resource(t, "item", 1, "앰프")
    room = resource(t)
    elsewhere = t.admin("POST", "/sites", {"name": "다른 사업장"}, 201)["id"]
    b = resource(t, "item", 1, "앰프", site=elsewhere)
    configure(t, b, policy(), code=404)
    configure(t, room, policy(), code=404)
    for bad in [
        policy(linked_ids=[a]),
        policy(linked_ids=[b]),
        policy(linked_ids=[room]),
        policy(duration_minutes=0),
        policy(pickup_minutes=1441),
        policy(max_quantity=2),
    ]:
        configure(t, a, bad, code=422)
    legacy = t.admin("POST", "/applications", application(t, "item", a), 201)
    action(t, legacy["id"], "approve")
    configure(t, a, policy())
    apply(t, "submit", loan(t, key, a), 409)
    action(t, legacy["id"], "cancel")
    with t.http.app.state.pool.connection() as db:
        for org, site in ((UUID(t.org), UUID(elsewhere)), (uuid4(), UUID(t.site))):
            bind(db, org, site)
            assert not db.execute("SELECT 1 FROM rental_rules").fetchone()
    configure(t, a, None, revision=1)
    submitted = public_form(t, key, "item", a)
    assert apply(t, "submit", submitted, 201)["state"] == "pending"
    apply(
        t, "submit", {**submitted, "nonce": secrets.token_hex(32), "rental": {"revision": 1}}, 422
    )
    apply(t, "submit", loan(t, key, a), 409)
