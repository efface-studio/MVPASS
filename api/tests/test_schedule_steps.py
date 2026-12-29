"""Reservation start steps must agree across server, calendar and the kiosk."""

from datetime import timedelta
from random import Random

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from facepass import applications, booking_rules, desk_applications
from facepass.booking_rules import Rules
from facepass.timetable import free_hours, midnight, validate
from tests.test_applications import resource
from tests.test_booking_rules import BASE, DAY, HOUR, TODAY, configure, rules
from tests.test_desk import CONTACT, Desk, station
from tests.test_desk_calendar import select, slots


def test_independent_duration_and_start():
    config = Rules.model_validate(rules(interval=45, start_interval=30, maximum=90))
    expected, _ = free_hours(config, DAY, TODAY, 7, [])
    assert [(start - BASE, end - BASE) for start, end in expected if start < BASE + 13 * HOUR] == [
        (9 * HOUR, 10 * HOUR + 1800),
        (9 * HOUR + 1800, 11 * HOUR),
        (10 * HOUR, 10 * HOUR + 2700),
    ]
    assert config.public(7)["start_interval"] == 30
    assert Rules.model_validate(rules()).start_step == 30
    for start, end in expected:
        validate(config, start, end, TODAY, 7)
        validate(config, start, start + 2700, TODAY, 7)
    for start, duration in [(555, 45), (585, 90), (600, 30), (600, 90), (630, 45)]:
        with pytest.raises(HTTPException):
            validate(config, BASE + start * 60, BASE + (start + duration) * 60, TODAY, 7)
    for invalid in (0, -10, 3, 300, True, "15"):
        with pytest.raises(ValidationError):
            Rules.model_validate(rules(start_interval=invalid))


@pytest.mark.parametrize("step", [5, 15, 20, 30, 45, 60, 120, 240])
def test_latest_end_matches_independent_scan(step):
    # Includes nested, crossing and adjacent ranges not aligned to either grid.
    rng = Random(431 + step)
    for duration in (5, 20, 30, 45, 90, 180):
        day = DAY + timedelta(days=1)
        base = midnight(day)
        first = 8 * 60 + 7
        cfg = Rules.model_validate(
            rules(
                interval=duration,
                minimum=duration,
                maximum=duration * 3,
                start_interval=step,
                special=[dict(day=day, hours=dict(start=first, end=1129), skip_breaks=False)],
                breaks=[dict(weekday=day.weekday(), start=677, end=724)],
            )
        )
        for _ in range(8):
            blocks = []
            for _ in range(8):
                begin = base + rng.randrange(432, 1178) * 60 + rng.randrange(0, 60)
                blocks.append((begin, begin + rng.randrange(1, 3300)))
            saved = list(blocks)
            minimum = rng.choice([0, duration, duration * 2])
            actual, _ = free_hours(cfg, day, TODAY, 7, blocks, minimum=minimum)
            expected = []
            for minute in range(first, 1129, step):
                start = base + 60 * minute
                for length in range(cfg.maximum, max(minimum, duration) - 1, -duration):
                    end = start + 60 * length
                    if end > base + 1129 * 60:
                        continue
                    blocked = blocks + [(base + 677 * 60, base + 724 * 60)]
                    if not any(a < end and start < b for a, b in blocked):
                        expected.append([start, end])
                        break
            assert actual == expected
            assert blocks == saved


def test_walk_in_from_last_start_does_not_round_up():
    cfg = Rules.model_validate(
        rules(walk_in=True, notice=0, interval=45, start_interval=30, maximum=90, walk_end="choice")
    )
    start = BASE + 9 * HOUR + 35 * 60
    assert cfg.immediate_end(start, 2700, 7, boundary=True) == BASE + 10 * HOUR + 15 * 60
    assert cfg.immediate_end(start, 2700, 7, boundary=False) == BASE + 10 * HOUR + 20 * 60
    later = Rules.model_validate(
        rules(walk_in=True, notice=0, interval=15, start_interval=60, walk_end="choice")
    )
    for elapsed in (900, 901):
        with pytest.raises(HTTPException) as exc:
            later.immediate_end(BASE + 9 * HOUR + elapsed, 900, 7, boundary=True)
        assert exc.value.status_code == 409


def test_kiosk_minute_masks_and_submission(trial, monkeypatch):
    for mod in (applications, booking_rules, desk_applications):
        monkeypatch.setattr(mod, "epoch", lambda: TODAY)
    ref = resource(trial, name="수업 공간", units=1)
    configure(trial, rules(interval=45, start_interval=30, maximum=90), ref)
    desk = Desk(station(trial))
    desk.go("장소 대관")
    setup = desk.go("수업 공간")
    req = desk.args(quantity="1", minutes="45")
    req["command"] = setup["picker"]
    card = slots(desk, req)
    assert card["interval"] == 30 and card["minutes"] == 45
    assert card["slots"][DAY.day - 1][:4] == "1110"
    assert select(desk, card, 585)["action"] == "rejected"
    form = select(desk, card, 570)
    assert form["action"] == "desk"
    desk.page = form["page"]
    assert desk.go("신청하기", **CONTACT)["title"] == "신청 확정"
    revised = slots(desk, dict(req, request_id=desk.args()["request_id"]))
    assert revised["slots"][DAY.day - 1][:4] == "0000"
