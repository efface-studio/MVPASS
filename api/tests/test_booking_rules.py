import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException

from facepass import applications, booking_rules
from facepass.booking_rules import Rules, midnight, validate
from facepass.db import bind
from facepass.manage import create_admin
from tests.test_applications import action, application, apply, portal, public_form, resource
from tests.test_local_attendance import paired

DAY = date(2026, 12, 21)
BASE = midnight(DAY)
HOUR = 3600
TODAY = BASE + 8 * HOUR


def rules(**changes):
    return {
        "weekly": [{"start": 540, "end": 1080}] * 6 + [None],
        "blocks": [
            {"day": DAY.isoformat(), "start": 660, "end": 780, "reason": "비공개 내부 점검"}
        ],
        "interval": 30,
        "maximum": 120,
        "advance_days": 7,
        "same_day": True,
        "cutoff": 720,
        "notice": 60,
        "cancel_notice": 30,
        "automatic": True,
        **changes,
    }


def configure(t, settings, ref="", revision=0, code=200):
    url = "/booking-rules/" + t.site + ("?resource_id=" + ref if ref else "")
    return t.admin("PUT", url, {"revision": revision, "settings": settings}, code)


def clock(monkeypatch, now=TODAY):
    for mod in (applications, booking_rules):
        monkeypatch.setattr(mod, "epoch", lambda: now)


def test_kst_limits_and_end_exclusive():
    schedule = Rules.model_validate(rules())

    def check(start, end, now=TODAY, policy=schedule):
        validate(policy, BASE + start, BASE + end, now, 365)

    check(9 * HOUR, 11 * HOUR)
    check(13 * HOUR, 14 * HOUR)
    check(17 * HOUR, 18 * HOUR)
    check(7 * 86400 + 9 * HOUR, 7 * 86400 + 10 * HOUR)
    for start, end in (
        (8, 9),
        (9.25, 10),
        (9, 10.75),
        (10, 11.5),
        (13, 15.5),
        (17, 19),
        (11, 12),
        (24 * 6 + 9, 24 * 6 + 10),
        (24 * 8 + 9, 24 * 8 + 10),
    ):
        with pytest.raises(HTTPException):
            check(int(start * HOUR), int(end * HOUR))
    with pytest.raises(HTTPException):
        check(9 * HOUR, 10 * HOUR, TODAY + 1)
    with pytest.raises(HTTPException):
        check(15 * HOUR, 16 * HOUR, BASE + 12 * HOUR)
    with pytest.raises(HTTPException):
        check(15 * HOUR, 16 * HOUR, policy=Rules.model_validate(rules(same_day=False)))


def test_default_override_privacy_and_locks(trial, monkeypatch):
    t = trial
    clock(monkeypatch)
    ref = resource(t)
    second = resource(t, name="체육관")
    key = portal(t)
    for bad in (
        rules(maximum=45),
        rules(weekly=[None] * 7),
        rules(interval=3),
        rules(advance_days=0, same_day=False),
        rules(notice=-1),
    ):
        configure(t, bad, code=422)
    configure(t, rules(), resource(t, kind="item"), code=404)
    assert configure(t, rules())["revision"] == 1
    configure(t, None, code=409)
    assert configure(t, rules(automatic=False), second)["inherited"] == rules()
    assert configure(t, None, second, revision=1)["settings"] is None
    catalog = apply(t, "catalog", {"key": key})
    assert "비공개" not in str(catalog) and all(
        r["booking"]["automatic"] for r in catalog["resources"] if r["kind"] == "room"
    )
    first = apply(t, "slots", {"key": key, "resource_id": ref})
    assert first["slots"][:2] == [
        [BASE + 9 * HOUR, BASE + 11 * HOUR],
        [BASE + 9 * HOUR + 1800, BASE + 11 * HOUR],
    ]
    assert first["slots"][4][0] == BASE + 13 * HOUR
    assert all(b - a <= 2 * HOUR for a, b in first["slots"])
    assert not apply(
        t, "slots", {"key": key, "resource_id": ref, "day": str(DAY + timedelta(days=6))}
    )["slots"]
    assert first == t.admin("POST", "/booking-slots/" + t.site, {"resource_id": ref})
    draft = {
        **public_form(t, key, "room", ref),
        "starts": BASE + 9 * HOUR,
        "ends": BASE + 10 * HOUR,
    }
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(
            pool.map(
                lambda _: t.http.post(
                    "/v1/apply/submit", json={**draft, "nonce": secrets.token_hex(32)}
                ),
                range(2),
            )
        )
    assert sorted(r.status_code for r in responses) == [201, 409]
    next_slot = apply(t, "slots", {"key": key, "resource_id": ref})["slots"][0][0]
    assert next_slot == BASE + 10 * HOUR
    draft["resource_id"] = second
    entry = apply(t, "submit", draft, 201)
    assert entry["state"] == "approved" and entry["cancel_until"] == BASE + 9 * HOUR - 1800
    configure(t, None, revision=1)
    clock(monkeypatch, entry["cancel_until"])
    apply(t, "cancel", {"key": key, "nonce": draft["nonce"]}, 409)
    action(t, entry["id"], "cancel")
    assert "booking" not in apply(t, "catalog", {"key": key})["resources"][0]


def test_signed_kiosk_staff_rules_and_site_isolation(trial, monkeypatch):
    t = trial
    d = paired(t)
    clock(monkeypatch)
    ref = resource(t)
    other = t.admin("POST", "/sites", {"name": "분관"}, 201)["id"]
    other_ref = resource(t, site=other)
    configure(t, rules(), other_ref, code=404)
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    configure(t, rules(automatic=False), ref)
    catalog = d.post("apply", {"kind": "room"})
    assert catalog["resources"][0]["booking"]["maximum"] == 120
    assert "비공개" not in str(catalog)
    slots = d.post("apply", {"kind": "room", "schedule": {"resource_id": ref}})
    assert slots["action"] == "schedule" and slots["slots"][0][0] == BASE + 9 * HOUR
    staff = application(t, "room", ref, starts=BASE + 10 * HOUR, ends=BASE + 12 * HOUR)
    t.admin("POST", "/applications", staff, 409)
    staff.pop("site_id")
    assert d.post("apply", {"kind": "room", "submission": staff})["action"] == "rejected"
    staff["ends"] = BASE + 11 * HOUR
    result = d.post("apply", {"kind": "room", "submission": staff})["receipt"]
    assert result["state"] == "pending"
    with t.http.app.state.pool.connection() as db:
        for org, site in ((t.org, other), (uuid4(), t.site)):
            bind(db, UUID(str(org)), UUID(site))
            assert not db.execute("SELECT 1 FROM booking_rules").fetchone()
    password = secrets.token_urlsafe(18)
    create_admin(t.slug, "branch", password, "manager", UUID(other))
    t.login("branch", password)
    t.admin("GET", "/booking-rules/" + t.site, status=403)
    configure(t, None, ref, revision=1, code=403)
