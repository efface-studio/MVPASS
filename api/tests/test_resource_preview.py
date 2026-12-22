import secrets
from datetime import timedelta
from uuid import UUID

from facepass import resource_preview
from facepass.manage import create_admin
from tests.test_applications import apply, portal, resource
from tests.test_booking_rules import BASE, DAY, HOUR, TODAY, configure, rules
from tests.test_rental_rules import policy
from tests.test_resource_policies import freeze, room_form


def scenario(t, ref, settings, code=200, **data):
    return t.admin(
        "POST",
        "/policy-preview/" + t.site,
        {
            "kind": "room",
            "resource_id": ref,
            "settings": settings,
            **data,
        },
        code,
    )


def test_dry_run_matches_real_approval_without_reserving(trial, monkeypatch):
    t = trial
    freeze(monkeypatch)
    monkeypatch.setattr(resource_preview, "epoch", lambda: TODAY)
    ref = resource(t)
    key = portal(t)
    config = rules(conditions={"cost": {"amount": 1000, "per_unit": True, "per_minutes": 30}})
    sample = {
        "starts": BASE + 9 * HOUR,
        "ends": BASE + 10 * HOUR,
        "source": "public",
        "quantity": 2,
    }
    check = scenario(t, ref, config, **sample)
    assert check["allowed"] and check["result"]["quote"]["amount"] == 4000
    assert not t.admin("GET", f"/booking-rules/{t.site}?resource_id={ref}")["settings"]
    assert t.admin("GET", "/applications")["total"] == 0
    configure(t, config, ref)
    real = apply(t, "submit", room_form(t, key, ref, quantity=2), 201)
    for k in ("starts", "ends", "state", "quote", "cancel_until"):
        assert real[k] == check["result"][k]
    repeat = scenario(t, ref, config, **sample)
    assert not repeat["allowed"] and repeat["alternative"]["starts"] == BASE + 10 * HOUR
    assert t.admin("GET", "/applications")["total"] == 1
    changed = rules(conditions={"before": 60})
    assert scenario(t, ref, changed, **sample)["alternative"]["starts"] == BASE + 13 * HOUR
    assert t.admin("GET", f"/booking-rules/{t.site}?resource_id={ref}")["settings"] == config


def test_no_personal_identity_required_and_no_unavailable_route(trial):
    t = trial
    ref = resource(t, "item", 3)
    loan = policy(
        members_only=True,
        conditions={
            "groups": ["청소년부"],
            "quota": {"daily": 1},
            "agreement": "보관함에 반납합니다.",
            "cost": {"amount": 1200, "groups": ["청소년부"], "discount": 50},
        },
    )
    values = {"kind": "item", "verified": True, "affiliation": "청소년부"}
    assert not scenario(t, ref, loan, **values)["allowed"]
    values["agreed"] = True
    result = scenario(t, ref, loan, **values)
    assert result["allowed"] and result["result"]["quote"]["amount"] == 600
    assert not scenario(t, ref, loan, **values, source="public")["allowed"]
    assert not scenario(t, ref, loan, **values, source="kiosk")["allowed"]
    assert not scenario(t, ref, loan, **{**values, "affiliation": "일반"})["allowed"]
    scenario(t, ref, loan, 422, **values, member_id=ref)
    assert t.admin("GET", "/applications")["total"] == 0
    assert t.admin("GET", "/resources")[0]["in_use"] == 0


def test_later_opening_honours_duration_and_limit(trial, monkeypatch):
    t = trial
    ref = resource(t)
    key = portal(t)
    freeze(monkeypatch)
    monkeypatch.setattr(resource_preview, "epoch", lambda: TODAY)
    config = rules(
        advance_days=3,
        weekly=[{"start": 540, "end": 600}, {"start": 540, "end": 570}, {"start": 540, "end": 780}]
        + [None] * 4,
    )
    configure(t, config, ref)
    unavailable = scenario(t, ref, config, starts=BASE + 10 * HOUR, ends=BASE + 11 * HOUR)
    offer = unavailable["alternative"]
    assert (
        offer["starts"] == BASE + 2 * 86400 + 9 * HOUR and offer["ends"] == offer["starts"] + HOUR
    )
    query = {
        "key": key,
        "resource_id": ref,
        "from_day": str(DAY + timedelta(days=1)),
        "minutes": 60,
    }
    schedule = apply(t, "slots", query)
    assert schedule["day"] == str(DAY + timedelta(days=2)) and schedule["minimum"] == 60
    assert schedule["slots"][0][0] == offer["starts"]
    apply(t, "slots", {**query, "day": str(DAY)}, 422)
    apply(t, "slots", {**query, "minutes": 50}, 422)
    assert not apply(t, "slots", {**query, "from_day": str(DAY + timedelta(days=4))})["slots"]
    assert not scenario(t, ref, config, starts=BASE + 3 * 86400, ends=BASE + 3 * 86400 + HOUR)[
        "alternative"
    ]


def test_site_locked_preview_is_not_an_access_grant(trial):
    t = trial
    ref = resource(t, "item", 3)
    other = t.admin("POST", "/sites", {"name": "다른 공간"}, 201)["id"]
    other_ref = resource(t, "item", site=other)
    scenario(t, other_ref, policy(), 404, kind="item")
    scenario(t, ref, policy(linked_ids=[other_ref]), 404, kind="item", linked_id=other_ref)
    password = secrets.token_urlsafe(25)
    create_admin(t.slug, "desk", password, "manager", UUID(other))
    t.login("desk", password)
    scenario(t, ref, policy(), 403, kind="item")
