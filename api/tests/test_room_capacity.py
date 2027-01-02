"""Venue recommendations do not relax inventory or exclusivity."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from tests.test_applications import action, apply, portal, resource
from tests.test_booking_rules import BASE, HOUR, configure, rules
from tests.test_rental_rules import configure as configure_item
from tests.test_rental_rules import policy
from tests.test_resource_policies import freeze, room_form


def test_limits_apply_to_picker_submission_and_approval(trial, monkeypatch):
    t = trial
    freeze(monkeypatch)
    key = portal(t)
    ref = resource(t, units=4)
    q = {"key": key, "resource_id": ref, "quantity": 6}
    configure(t, rules(), ref)
    apply(t, "slots", q, 409)
    apply(t, "submit", room_form(t, key, ref, quantity=6), 409)
    configure(
        t,
        rules(
            conditions={
                "capacity_mode": "advisory",
                "review_excess": True,
                "capacity_ceiling": 7,
                "reserve": 1,
            }
        ),
        ref,
        revision=1,
    )
    assert apply(t, "slots", q)["slots"][0][0] == BASE + 9 * HOUR
    apply(t, "slots", dict(q, quantity=7), 409)
    apply(t, "submit", room_form(t, key, ref, quantity=7), 409)
    result = apply(t, "submit", room_form(t, key, ref, quantity=6), 201)
    assert result["state"] == "pending"
    action(t, result["id"], "approve")
    apply(t, "submit", room_form(t, key, ref, quantity=1), 409)
    assert (
        apply(t, "submit", room_form(t, key, ref, hour=10, quantity=4), 201)["state"] == "approved"
    )


def test_advisory_cannot_overbook_prior_exclusive_or_leak_to_another_room(trial, monkeypatch):
    t = trial
    freeze(monkeypatch)
    key = portal(t)
    ref = resource(t, units=3)
    other = resource(t, units=3, name="두 번째 장소")
    configure(t, rules(), ref)
    apply(t, "submit", room_form(t, key, ref), 201)
    configure(t, rules(conditions={"capacity_mode": "advisory", "shared": True}), ref, revision=1)
    apply(t, "submit", room_form(t, key, ref, quantity=1), 409)
    slots = apply(t, "slots", {"key": key, "resource_id": ref, "quantity": 15})
    assert slots["slots"][0][0] == BASE + 10 * HOUR
    assert (
        apply(t, "submit", room_form(t, key, ref, hour=10, quantity=15), 201)["state"] == "approved"
    )
    apply(t, "submit", room_form(t, key, other, quantity=15), 409)


def test_total_across_teams_triggers_review_and_shared_limit(trial, monkeypatch):
    t = trial
    freeze(monkeypatch)
    key = portal(t)
    ref = resource(t, units=5)
    configure(
        t,
        rules(
            conditions={
                "capacity_mode": "advisory",
                "review_excess": True,
                "shared": True,
                "capacity_ceiling": 8,
                "hold_pending": True,
            }
        ),
        ref,
    )

    def visit(_):
        return t.http.post("/v1/apply/submit", json=room_form(t, key, ref, quantity=4))

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(visit, range(3)))
    assert sorted(r.status_code for r in results) == [201, 201, 409]
    assert sorted(r.json()["state"] for r in results if r.status_code == 201) == [
        "approved",
        "pending",
    ]


@pytest.mark.parametrize(
    "conditions",
    [
        {"review_excess": True},
        {"capacity_mode": "advisory", "reserve": 1},
        {"capacity_mode": "advisory", "capacity_ceiling": 4},
        {"capacity_mode": "advisory", "capacity_ceiling": 8, "maximum": 9},
        {"capacity_mode": "fake"},
    ],
)
def test_no_inconsistent_or_unknown_capacity_policy(trial, conditions):
    ref = resource(trial, units=5)
    configure(trial, rules(conditions=conditions), ref, code=422)


def test_rental_cannot_accept_recommended_stock(trial):
    ref = resource(trial, kind="item", units=5)
    configure_item(trial, ref, policy(conditions={"capacity_mode": "advisory"}), code=422)
