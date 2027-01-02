"""Same-day admission uses the published rules and the final server clock."""

import pytest
from fastapi import HTTPException

from facepass import applications, booking_rules, desk_applications, resource_preview
from tests.test_applications import apply, portal, resource
from tests.test_booking_rules import BASE, DAY, HOUR, configure, rules
from tests.test_desk import CONTACT, Desk, station
from tests.test_resource_policies import room_form
from tests.test_resource_preview import scenario

OPEN = BASE + 9 * HOUR


def clock(patch, now):
    for mod in (applications, booking_rules, desk_applications, resource_preview):
        patch.setattr(mod, "epoch", lambda: now)


def setup(**changes):
    return rules(walk_in=True, notice=0, **changes)


@pytest.mark.parametrize(
    "after, length, end",
    [(0, 30, 30), (7, 30, 30), (7, 60, 60), (30, 30, 60), (59, 30, 60), (80, 30, 90)],
)
def test_slot_alignment_on_an_exception_day(after, length, end):
    day = {"day": str(DAY), "hours": {"start": 555, "end": 720}}
    rule = booking_rules.Rules.model_validate(setup(walk_end="boundary", special=[day]))
    origin = OPEN + 15 * 60
    assert (
        rule.immediate_end(origin + after * 60, length * 60, 2, boundary=True) == origin + end * 60
    )


def test_minimum_and_restrictions_are_checked_to_the_second():
    cfg = setup(
        walk_end="choice",
        walk_minimum=10,
        breaks=[{"weekday": DAY.weekday(), "start": 600, "end": 615}],
    )
    rule = booking_rules.Rules.model_validate(cfg)
    assert rule.immediate_end(OPEN + 1200, 1800, 1, boundary=True) == OPEN + 1800
    assert rule.immediate_end(OPEN + 1201, 1800, 1, boundary=False) == OPEN + 3001
    assert rule.immediate_end(OPEN + 1201, 3600, 1, boundary=True) == OPEN + 3600
    for offset, duration in (
        (1201, 1800),
        (-1, 1800),
        (0, 0),
        (0, 1799),
        (1801, 3600),
        (3600, 1800),
        (7200, 1800),
        (3 * HOUR, 1800),
        (0, 9000),
    ):
        with pytest.raises(HTTPException):
            rule.immediate_end(OPEN + offset, duration, 1, boundary=True)


def test_duration_mode_cannot_be_forced_to_align():
    rule = booking_rules.Rules.model_validate(setup())
    assert rule.immediate_end(OPEN + 421, 1800, 7, boundary=False) == OPEN + 2221
    with pytest.raises(HTTPException):
        rule.immediate_end(OPEN + 421, 1800, 7, boundary=True)


def test_preview_price_real_receipt_and_ordinary_web_booking(trial, monkeypatch):
    t = trial
    now = OPEN + 12 * 60
    clock(monkeypatch, now)
    ref = resource(t)
    key = portal(t)
    d = station(t)
    cfg = setup(
        walk_end="choice", walk_minimum=5, conditions={"cost": {"amount": 1000, "per_minutes": 10}}
    )
    configure(t, cfg, ref)
    for boundary, until, amount in [(False, now + 1800, 3000), (True, OPEN + 1800, 2000)]:
        p = scenario(
            t, ref, cfg, source="kiosk", starts=0, ends=1800, walk_in=True, boundary=boundary
        )
        assert p["allowed"] and p["result"]["ends"] == until
        assert p["result"]["quote"]["amount"] == amount
    assert t.admin("GET", "/applications")["total"] == 0
    reserved = room_form(t, key, ref, starts=OPEN + 1800, ends=OPEN + 3600)
    assert apply(t, "submit", reserved, 201)["state"] == "approved"
    apply(t, "submit", room_form(t, key, ref, starts=now, ends=OPEN + 1800), 422)
    assert not scenario(
        t, ref, cfg, source="kiosk", starts=0, ends=1800, walk_in=True, boundary=False
    )["allowed"]
    desk = Desk(d)
    desk.go("장소 대관")
    actions = desk.go("연습실")["actions"]
    assert {"지금 바로 이용", "시간표에 맞춰 이용"} <= {a["label"] for a in actions}
    form = desk.go("시간표에 맞춰 이용", quantity="1", minutes="30")
    assert "09시 30분까지" in form["detail"] and "2,000원" in form["detail"]
    result = desk.go("신청하기", **CONTACT)
    assert result["title"] == "이용 중"
    rows = t.admin("GET", "/applications")["items"]
    assert len(rows) == 2
    assert any(row["starts"] == now and row["ends"] == OPEN + 1800 for row in rows)


@pytest.mark.parametrize("offset", [25 * 60 + 1, 30 * 60, 35 * 60])
def test_submission_never_moves_to_next_slot_after_filling_form(trial, monkeypatch, offset):
    t = trial
    clock(monkeypatch, OPEN + 22 * 60)
    ref = resource(t)
    cfg = setup(walk_end="boundary", walk_minimum=5)
    configure(t, cfg, ref)
    d = station(t)
    desk = Desk(d)
    desk.go("장소 대관")
    desk.go("연습실")
    desk.go("지금 바로 이용", quantity="2", minutes="30")
    clock(monkeypatch, OPEN + offset)
    assert d.post("desk", desk.args("신청하기", **CONTACT))["action"] == "rejected"
    assert t.admin("GET", "/applications")["total"] == 0


def test_invalid_walk_in_limits_and_methods_do_not_persist(trial):
    ref = resource(trial)
    for change in (
        {"walk_minimum": 121},
        {"walk_minimum": True},
        {"walk_minimum": -1},
        {"walk_end": "free"},
    ):
        configure(trial, setup(**change), ref, code=422)
    configure(trial, setup(walk_end="boundary", walk_minimum=1), ref)
