"""Weekly maintenance windows can be limited to a term and skipped per occurrence."""

from datetime import timedelta

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from facepass.booking_rules import Rules
from facepass.timetable import Break, free_hours, midnight, validate
from tests.test_applications import apply, portal, public_form, resource
from tests.test_booking_rules import DAY, HOUR, TODAY, clock, configure, rules

WED = DAY + timedelta(days=2)
PAUSE = {"weekday": 2, "start": 900, "end": 1020}


def weekly(n):
    return WED + timedelta(weeks=n)


def term(**changes):
    return {**PAUSE, "first": WED, "last": weekly(3), "exceptions": [weekly(1)], **changes}


@pytest.mark.parametrize(
    "values",
    [
        {"first": weekly(4)},
        {"last": WED - timedelta(days=1)},
        {"first": DAY, "last": DAY + timedelta(days=1)},
        {"exceptions": [DAY]},
        {"exceptions": [weekly(-1)]},
        {"exceptions": [weekly(4)]},
        {"exceptions": [WED, WED]},
        {"exceptions": [weekly(n) for n in range(101)], "last": None},
    ],
)
def test_validate_weekday_and_disjoint_exceptions(values):
    with pytest.raises(ValidationError):
        Break.model_validate(term(**values))


def test_period_boundaries_and_other_maintenance():
    cfg = Rules.model_validate(
        rules(breaks=[term(), {**PAUSE, "start": 960, "end": 990}], advance_days=60, blocks=[])
    )
    for n in [-1, 0, 1, 2, 3, 4]:
        day = weekly(n)
        start = midnight(day) + 14 * HOUR + 1800
        available, _ = free_hours(cfg, day, TODAY - 14 * 86400, 60, [])
        blocked = n in (0, 2, 3)
        assert dict(available)[start] == start + (1800 if blocked else 5400)
        validate(cfg, start, start + 1800, TODAY - 14 * 86400, 60)
        if blocked:
            with pytest.raises(HTTPException) as conflict:
                validate(cfg, start, start + HOUR, TODAY - 14 * 86400, 60)
            assert conflict.value.status_code == 409
        else:
            validate(cfg, start, start + HOUR, TODAY - 14 * 86400, 60)
        with pytest.raises(HTTPException):
            validate(cfg, start + 5400, start + 7200, TODAY - 14 * 86400, 60)
    assert not list(cfg.stops(DAY))
    assert "breaks" not in cfg.public(60)


def test_single_day_period_and_special_opening_keeps_specific_closure():
    cfg = Rules.model_validate(
        rules(
            breaks=[term(last=WED, exceptions=[]), PAUSE],
            blocks=[{"day": WED, "start": 960, "end": 990}],
            special=[{"day": WED, "hours": {"start": 540, "end": 1080}, "skip_breaks": True}],
        )
    )
    base = midnight(WED)
    assert list(cfg.stops(WED)) == [(base + 960 * 60, base + 990 * 60)]
    assert len(list(cfg.stops(weekly(1)))) == 1
    assert len(list(cfg.stops(weekly(-3)))) == 1
    assert Break.model_validate(term(last=WED, exceptions=[])).scheduled(WED)
    assert not Break.model_validate(term(last=None)).scheduled(weekly(-1))
    assert Break.model_validate(term(first=None)).scheduled(weekly(-1))


def test_room_override_weekly_closure_rechecked_on_post(trial, monkeypatch):
    clock(monkeypatch)
    ref, other = resource(trial), resource(trial, name="다목적실")
    key = portal(trial)
    pause = Break.model_validate(term()).model_dump(mode="json")
    configure(trial, rules())
    configure(trial, rules(breaks=[pause]), ref)
    start = midnight(WED) + 14 * HOUR + 1800
    form = {"key": key, "day": WED.isoformat(), "minutes": 60}

    def open_at(room):
        return start in dict(apply(trial, "slots", {**form, "resource_id": room})["slots"])

    assert not open_at(ref) and open_at(other)
    assert "exceptions" not in str(apply(trial, "catalog", {"key": key}))
    apply(
        trial,
        "submit",
        {**public_form(trial, key, "room", ref), "starts": start, "ends": start + HOUR},
        409,
    )
    pause["exceptions"].append(WED.isoformat())
    configure(trial, rules(breaks=[pause]), ref, revision=1)
    assert open_at(ref)
    apply(
        trial,
        "submit",
        {**public_form(trial, key, "room", ref), "starts": start, "ends": start + HOUR},
        201,
    )
