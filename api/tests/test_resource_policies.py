"""Integration tests with synthetic resources, users and site sessions."""

import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from fastapi import HTTPException

from facepass import applications, booking_rules, rentals, resource_changes, timetable
from tests.test_applications import action, apply, portal, public_form, resource
from tests.test_booking_rules import BASE, DAY, HOUR, TODAY, configure, rules
from tests.test_forms import QUESTIONS
from tests.test_rental_rules import configure as set_item
from tests.test_rental_rules import loan, policy
from tests.test_web_members import Browser


def freeze(patch, now=TODAY):
    for module in [applications, booking_rules, rentals, resource_changes]:
        patch.setattr(module, "epoch", lambda: now)


def room_form(t, key, ref, hour=9, **kwargs):
    return {
        **public_form(t, key, "room", ref),
        "starts": BASE + hour * HOUR,
        "ends": BASE + (hour + 1) * HOUR,
        **kwargs,
    }


def adjust(t, draft, action, version=1, expect=200, **changes):
    return apply(
        t,
        "adjust",
        {
            "key": draft["key"],
            "nonce": draft["nonce"],
            "version": version,
            "action": action,
            **changes,
        },
        expect,
    )


def test_opening_schedule_and_private_closures(trial, monkeypatch):
    t = trial
    freeze(monkeypatch)
    ref = resource(t)
    key = portal(t)
    closed = str(DAY + timedelta(days=1))
    sunday = str(DAY + timedelta(days=6))
    next_week = str(DAY + timedelta(days=7))
    config = rules(
        minimum=60,
        breaks=[{"weekday": 0, "start": 840, "end": 900}],
        closures=[{"first": closed, "last": closed, "reason": "내부 행사 준비"}],
        special=[{"day": sunday, "hours": {"start": 600, "end": 690}}],
        release_at=540,
        last_day=next_week,
    )
    configure(t, config, ref)
    catalog = apply(t, "catalog", {"key": key})
    assert "내부 행사 준비" not in str(catalog)

    def slots(day):
        return apply(t, "slots", {"key": key, "resource_id": ref, "day": day})

    result = slots(str(DAY))
    assert result["minimum"] == 60
    assert all(
        b - a >= 3600 and (a >= BASE + 15 * HOUR or b <= BASE + 14 * HOUR)
        for a, b in result["slots"]
    )
    assert not slots(closed)["slots"]
    assert slots(sunday)["slots"][0][0] == BASE + 6 * 86400 + 10 * HOUR
    assert not slots(next_week)["slots"]
    freeze(monkeypatch, TODAY + HOUR)
    assert slots(next_week)["slots"]
    apply(t, "submit", room_form(t, key, ref, 14), 409)
    apply(t, "submit", room_form(t, key, ref, 15, ends=BASE + 15 * HOUR + 1800), 422)
    configure(t, {**config, "special": config["special"] * 2}, ref, revision=1, code=422)
    configure(t, {**config, "first_day": "2027-01-01"}, ref, revision=1, code=422)


def test_intake_channels_custom_questions_and_explicit_terms(trial, monkeypatch):
    t = trial
    freeze(monkeypatch)
    key = portal(t)
    ref = resource(t)
    controls = {
        "channels": ["public"],
        "agreement": "이용 후 정리합니다.",
        "criteria": [{"key": "f_age", "allowed": ["고등", "중등"]}],
    }
    config = rules(conditions=controls)
    configure(t, config, ref, code=409)
    url = f"/forms/{t.site}/room"
    t.admin("PUT", url, {"revision": 0, "fields": QUESTIONS})
    configure(t, config, ref)
    t.admin("PUT", url, {"revision": 1, "fields": []}, 409)
    info = apply(t, "catalog", {"key": key})["resources"][0]["conditions"]
    assert info["token"] and "criteria" not in info
    draft = room_form(
        t,
        key,
        ref,
        contact={"name": "신청자", "phone": "01000000000"},
        form={"revision": 1, "answers": {"f_age": "고등"}},
    )
    apply(t, "submit", draft, 409)
    apply(
        t,
        "submit",
        {
            **draft,
            "agreement": info["token"],
            "form": {"revision": 1, "answers": {"f_age": "초등"}},
        },
        409,
    )
    assert apply(t, "submit", {**draft, "agreement": info["token"]}, 201)["state"] == "approved"
    device, _ = t.pair(t.site, "android", "attendance")
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    clean = {k: v for k, v in draft.items() if k != "key"}
    assert (
        device.post(
            "apply", {"kind": "room", "submission": {**clean, "nonce": secrets.token_hex(32)}}
        )["action"]
        == "rejected"
    )
    t.admin("POST", "/booking-slots/" + t.site, {"resource_id": ref}, 409)


def test_shared_space_and_concurrent_holds(trial, monkeypatch):
    t = trial
    freeze(monkeypatch)
    key = portal(t)
    ref = resource(t, units=6)
    controls = {
        "shared": True,
        "minimum": 2,
        "step": 2,
        "reserve": 2,
        "before": 15,
        "after": 30,
        "hold_pending": True,
        "review_minutes": 15,
    }
    configure(t, rules(automatic=False, conditions=controls), ref)
    apply(t, "submit", room_form(t, key, ref, quantity=3), 422)
    apply(t, "submit", room_form(t, key, ref, quantity=6), 409)

    def attempt(_):
        return t.http.post("/v1/apply/submit", json=room_form(t, key, ref, quantity=2))

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(attempt, range(3)))
    assert sorted(r.status_code for r in results) == [201, 201, 409]
    winner = next(r.json() for r in results if r.status_code == 201)
    assert winner["state"] == "pending" and winner["deadline"] == TODAY + 900
    apply(t, "submit", room_form(t, key, ref, hour=10, quantity=2), 409)
    assert (
        apply(t, "slots", {"key": key, "resource_id": ref, "quantity": 2})["slots"][0][0]
        == BASE + 13 * HOUR
    )
    freeze(monkeypatch, TODAY + 900)
    action(t, winner["id"], "approve", 409)
    assert t.admin("GET", "/applications?state=expired")["total"] == 2
    assert t.admin("GET", "/application-counts")[0]["pending"] == 0
    assert (
        apply(t, "submit", room_form(t, key, ref, hour=10, quantity=2), 201)["state"] == "pending"
    )


def test_versioned_rescheduling_and_frozen_checkin(trial, monkeypatch):
    t = trial
    freeze(monkeypatch)
    key = portal(t)
    ref = resource(t)
    controls = {
        "change_count": 1,
        "change_notice": 45,
        "before": 15,
        "arrive_before": 10,
        "arrive_after": 10,
        "self_start": True,
        "self_finish": True,
        "allow_cancel": False,
    }
    configure(t, rules(conditions=controls), ref)
    draft = room_form(t, key, ref)
    row = apply(t, "submit", draft, 201)
    assert row["changes_left"] == 1 and not row["cancel_allowed"]
    receipt = {"key": key, "nonce": draft["nonce"]}
    apply(t, "cancel", receipt, 409)
    old = apply(t, "change-slots", {**receipt, "resource_id": ref})
    assert old["slots"][0][0] == draft["starts"]
    edit = {"starts": BASE + 13 * HOUR, "ends": BASE + 14 * HOUR, "quantity": 2}
    updated = adjust(t, draft, "change", **edit)
    assert updated["changes_left"] == 0 and updated["state"] == "pending"
    adjust(t, draft, "change", expect=409, **edit)
    adjust(t, draft, "change", version=2, expect=409, **{**edit, "quantity": 3})
    assert apply(t, "submit", draft, 201)["quantity"] == 2
    approved = action(t, row["id"], "approve")
    assert approved["deadline"] == edit["starts"] + 600
    configure(t, None, ref, revision=1)
    freeze(monkeypatch, edit["starts"] - 601)
    adjust(t, draft, "start", 3, 409)
    freeze(monkeypatch, edit["starts"] - 600)
    assert adjust(t, draft, "start", 3)["state"] == "in_use"
    assert adjust(t, draft, "finish", 4)["state"] == "completed"
    adjust(t, draft, "finish", 4, 409)


def test_site_rental_defaults_schedule_and_linked_units(trial, monkeypatch):
    t = trial
    freeze(monkeypatch)
    key = portal(t)
    ref = resource(t, "item", 3, "마이크")
    linked = resource(t, "item", 2, "스탠드")
    url = "/rental-rules/" + t.site
    terms = policy(
        mode="scheduled",
        calendar=rules(),
        max_quantity=3,
        self_service=True,
        conditions={"self_finish": True},
    )
    t.admin("PUT", url, {"settings": terms, "revision": 0})
    assert t.admin("GET", url + "/" + linked)["inherited"] == terms
    first = apply(t, "catalog", {"key": key})["resources"][0]
    assert (
        first["rental"]["revision"] == rentals.SITE_VERSION + 1
        and first["booking"]["interval"] == 30
    )
    set_item(
        t, ref, {**terms, "linked_ids": [linked], "link_required": True, "link_per_unit": True}
    )
    slot = {"key": key, "resource_id": ref, "kind": "item", "quantity": 2, "linked_id": linked}
    assert apply(t, "slots", slot)["slots"][0][0] == BASE + 9 * HOUR
    apply(t, "slots", {**slot, "quantity": 3}, 409)
    draft = {
        **loan(t, key, ref, linked, quantity=2),
        "starts": BASE + 9 * HOUR,
        "ends": BASE + 10 * HOUR,
    }
    apply(t, "submit", {**draft, "rental": {"revision": 1}}, 409)
    result = apply(t, "submit", draft, 201)
    assert result["state"] == "approved" and result["rental"]["linked_count"] == 2
    assert apply(t, "slots", slot)["slots"][0][0] == BASE + 10 * HOUR
    freeze(monkeypatch, BASE + 9 * HOUR + 60)
    started = adjust(t, draft, "start")
    assert started["ends"] == draft["ends"]
    assert [r["in_use"] for r in t.admin("GET", "/resources")] == [2, 2]
    assert adjust(t, draft, "finish", 2)["state"] == "completed"
    assert t.admin("PUT", url, {"settings": None, "revision": 1})["revision"] == 2


def test_manual_pickup_extension_and_return_window(trial, monkeypatch):
    t = trial
    freeze(monkeypatch, BASE + 9 * HOUR)
    ref = resource(t, "item", 1)
    key = portal(t)
    controls = {
        "review_minutes": 15,
        "extension_count": 1,
        "extension_minutes": 30,
        "extension_window": 15,
        "self_extend": True,
        "self_finish": True,
        "after": 10,
    }
    set_item(
        t, ref, policy(review=True, conditions=controls, calendar=rules(), return_in_hours=True)
    )
    draft = loan(t, key, ref)
    row = apply(t, "submit", draft, 201)
    assert row["state"] == "pending"
    now = BASE + 9 * HOUR + 5 * 60
    freeze(monkeypatch, now)
    approved = action(t, row["id"], "approve")
    assert approved["pickup_until"] == now + 600
    adjust(t, draft, "start", 2, 409)
    live = action(t, row["id"], "start")
    adjust(t, draft, "extend", 3, 409)
    freeze(monkeypatch, live["ends"] - 15 * 60)
    extended = adjust(t, draft, "extend", 3)
    assert extended["ends"] == live["ends"] + 1800 and not extended["extensions_left"]
    adjust(t, draft, "extend", 4, 409)
    close = adjust(t, draft, "finish", 4)
    assert close["state"] == "completed"
    apply(t, "submit", loan(t, key, ref), 409)
    freeze(monkeypatch, close["finished_at"] + 600)
    apply(t, "submit", loan(t, key, ref), 409)
    freeze(monkeypatch, BASE + 13 * HOUR)
    assert apply(t, "submit", loan(t, key, ref), 201)["state"] == "pending"


def test_verified_site_quota_and_discount(trial):
    t = trial
    web = Browser(t).active()
    one = resource(t, "item", 3, "사진기")
    two = resource(t, "item", 3, "녹음기")
    terms = policy(
        members_only=True,
        duration_minutes=15,
        self_service=True,
        conditions={
            "groups": ["정기 회원"],
            "quota": {"scope": "site", "weekly": 1},
            "cost": {
                "amount": 1000,
                "per_minutes": 10,
                "deposit": 5000,
                "discount": 25,
                "groups": ["정기 회원"],
            },
            "self_finish": True,
        },
    )
    for ref in (one, two):
        set_item(t, ref, terms)
    key = portal(t)
    apply(t, "submit", loan(t, key, one), 409)

    def submit(ref):
        draft = loan(t, key, ref)
        del draft["key"]
        return t.http.post("/v1/member/applications", json=draft, headers=web.headers)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(submit, [one, two]))
    assert sorted(r.status_code for r in results) == [201, 409]
    result = next(r.json() for r in results if r.status_code == 201)
    assert result["quote"] == {"base": 2000, "amount": 1500, "deposit": 5000}
    edit = f"applications/{result['id']}/adjust"
    other = Browser(t, "other").active()
    other.send("POST", edit, {"version": 1, "action": "finish"}, 404)
    web.login()
    assert web.send("POST", edit, {"version": 1, "action": "finish"})["state"] == "completed"
    assert submit(one).status_code == 409


def test_closed_special_day_and_invalid_minimum():
    values = timetable.Calendar.model_validate(rules(special=[{"day": str(DAY), "hours": None}]))
    with pytest.raises(HTTPException):
        values.operating(BASE + 9 * HOUR, BASE + 10 * HOUR)


def test_membership_must_cover_return_only_when_configured(trial):
    t = trial
    web = Browser(t).active()
    ref = resource(t, "item", 1, "사물함 열쇠")
    set_item(t, ref, policy(members_only=True, conditions={"require_valid_until_end": True}))
    draft = loan(t, "", ref)
    draft.pop("key")
    web.send("POST", "applications", draft, 409)
    set_item(t, ref, policy(members_only=True), revision=1)
    draft["rental"]["revision"] = 2
    assert web.send("POST", "applications", draft, 201)["state"] == "approved"


def test_personal_limits_count_loan_minutes_and_all_linked_units(trial):
    t = trial
    web = Browser(t).active()
    ref = resource(t, "item", 8, "테스트 패드")
    pen = resource(t, "item", 8, "테스트 펜")
    for item, number in ((ref, True), (pen, False)):
        set_item(
            t,
            item,
            policy(
                max_quantity=4,
                members_only=True,
                duration_minutes=10,
                pickup_minutes=30,
                linked_ids=[pen] if number else [],
                link_per_unit=number,
                conditions={"quota": {"scope": "site", "active_units": 4, "daily_minutes": 20}},
            ),
        )

    def submit(qty, status):
        data = loan(t, "", ref, pen, quantity=qty)
        del data["key"]
        return web.send("POST", "applications", data, status)

    submit(3, 409)
    first = submit(1, 201)
    assert first["state"] == "approved"
    submit(2, 409)
    second = submit(1, 201)
    assert action(t, first["id"], "start")["state"] == "in_use"
    action(t, first["id"], "finish")
    submit(1, 409)
    assert web.send("POST", "applications/" + second["id"] + "/cancel", {})["state"] == "canceled"
    submit(1, 201)


def test_new_terms_cannot_be_accepted_by_rescheduling(trial, monkeypatch):
    t = trial
    freeze(monkeypatch)
    key = portal(t)
    ref = resource(t)
    controls = {"change_count": 2, "review_changes": False}
    configure(t, rules(conditions=controls), ref)
    draft = room_form(t, key, ref)
    apply(t, "submit", draft, 201)
    changed = rules(conditions={**controls, "agreement": "비품 정리에 동의합니다."})
    configure(t, changed, ref, revision=1)
    adjust(t, draft, "change", expect=409, starts=draft["starts"], ends=draft["ends"], quantity=2)
    assert (
        apply(t, "receipt", {"key": key, "nonce": draft["nonce"]})["quantity"] == draft["quantity"]
    )


def test_pickup_window_must_not_cross_closing(trial, monkeypatch):
    t = trial
    key = portal(t)
    ref = resource(t, "item", 2)
    freeze(monkeypatch, BASE + 17 * HOUR + 55 * 60)
    set_item(t, ref, policy(calendar=rules(), pickup_minutes=10))
    assert apply(t, "catalog", {"key": key})["resources"][0]["rental"]["available"] == 0
    apply(t, "submit", loan(t, key, ref), 422)
    set_item(t, ref, policy(calendar=rules(), pickup_minutes=5), revision=1)
    assert apply(t, "submit", loan(t, key, ref, revision=2), 201)["state"] == "approved"
