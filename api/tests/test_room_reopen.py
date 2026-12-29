"""Canceled venue seats have an explicit, non-renewable release time."""

from datetime import datetime, timedelta

import pytest

from facepass.security import epoch
from facepass.timetable import KST, midnight
from tests.test_applications import action, apply, portal, resource
from tests.test_booking_rules import BASE, DAY, HOUR, TODAY, configure, rules
from tests.test_resource_policies import freeze, room_form
from tests.test_web_members import Browser

START = BASE + 9 * HOUR


def slots(ref, quantity=1):
    return {"resource_id": ref, "day": DAY.isoformat(), "quantity": quantity}


def opening(reply):
    return any(start == START for start, _ in reply["slots"])


def test_reopen_uses_original_terms_and_is_not_extended_by_duplicate_cancel(trial, monkeypatch):
    t = trial
    key = portal(t)
    ref = resource(t)
    other = resource(t, name="또 다른 시설")
    freeze(monkeypatch)
    configure(t, rules(notice=0), "")
    configure(t, rules(notice=0, conditions={"reopen_delay": 10}), ref)
    draft = room_form(t, key, ref)
    apply(t, "submit", draft, 201)
    configure(t, rules(notice=0), ref, revision=1)
    receipt = {"key": key, "nonce": draft["nonce"]}
    assert apply(t, "cancel", receipt)["state"] == "canceled"
    freeze(monkeypatch, TODAY + 599)
    apply(t, "cancel", receipt)
    query = {"key": key, **slots(ref)}
    assert not opening(apply(t, "slots", query))
    assert opening(apply(t, "slots", {**query, "resource_id": other}))
    apply(t, "submit", room_form(t, key, ref), 409)
    apply(t, "submit", room_form(t, key, ref, hour=10), 201)
    freeze(monkeypatch, TODAY + 600)
    assert opening(apply(t, "slots", query))
    apply(t, "submit", room_form(t, key, ref), 201)


@pytest.mark.parametrize("hold_pending", [False, True])
def test_cancel_cannot_hold_an_unreserved_slot(trial, monkeypatch, hold_pending):
    t = trial
    key = portal(t)
    ref = resource(t)
    freeze(monkeypatch)
    configure(
        t,
        rules(automatic=False, conditions={"hold_pending": hold_pending, "reopen_delay": 10}),
        ref,
    )
    request = apply(t, "submit", room_form(t, key, ref), 201)
    assert request["state"] == "pending"
    action(t, request["id"], "cancel")
    assert opening(apply(t, "slots", {"key": key, **slots(ref)})) != hold_pending


def test_public_delay_reserves_only_actual_seats_in_shared_room(trial, monkeypatch):
    t = trial
    key = portal(t)
    ref = resource(t, units=6)
    freeze(monkeypatch)
    configure(t, rules(conditions={"shared": True, "reopen_delay": 10}), ref)
    request = apply(t, "submit", room_form(t, key, ref, quantity=4), 201)
    action(t, request["id"], "cancel")
    assert opening(apply(t, "slots", {"key": key, **slots(ref, 2)}))
    assert not opening(apply(t, "slots", {"key": key, **slots(ref, 3)}))
    apply(t, "submit", room_form(t, key, ref, quantity=2), 201)


@pytest.mark.parametrize("staff", [False, True])
def test_member_only_rebooking_delay_and_staff_cancellation(trial, monkeypatch, staff):
    t = trial
    web = Browser(t).active()
    ref = resource(t, units=6)
    now = epoch()
    day = datetime.fromtimestamp(now, KST).date() + timedelta(days=1)
    start = midnight(day) + 9 * HOUR
    query = {**slots(ref, 6), "day": day.isoformat()}
    freeze(monkeypatch, now)
    configure(
        t,
        rules(
            notice=0,
            weekly=[{"start": 540, "end": 1080}] * 7,
            blocks=[],
            conditions={"shared": True, "reopen_delay": 5, "rebook_delay": 20},
        ),
        ref,
    )

    def can_book(browser):
        return any(at == start for at, _ in browser.send("POST", "slots", query)["slots"])

    def draft():
        data = room_form(t, "", ref, quantity=6, starts=start, ends=start + HOUR)
        del data["key"]
        return data

    first = web.send("POST", "applications", draft(), 201)
    if staff:
        action(t, first["id"], "cancel")
    else:
        web.send("POST", f"applications/{first['id']}/cancel")
    freeze(monkeypatch, now + 300)
    assert can_book(web) == staff
    if not staff:
        web.send("POST", "applications", draft(), 409)
        other = Browser(t, "reader2").active()
        assert can_book(other)
        web.login()
        freeze(monkeypatch, now + 1200)
        assert can_book(web)
    web.send("POST", "applications", draft(), 201)


@pytest.mark.parametrize(
    "settings",
    [
        {"reopen_delay": -1},
        {"reopen_delay": 1441},
        {"reopen_delay": True},
        {"rebook_delay": 4, "reopen_delay": 5},
        {"rebook_delay": 20, "audience": "guests"},
        {"rebook_delay": 20, "allow_cancel": False},
    ],
)
def test_invalid_release_conditions(trial, settings):
    configure(trial, rules(conditions=settings), resource(trial), code=422)
