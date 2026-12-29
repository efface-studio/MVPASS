"""The site and room overrides can only narrow platform-delegated time choices."""

import pytest
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from facepass import center_members
from facepass.service_policy import Operations
from tests.test_booking_rules import configure, rules
from tests.test_center_desk import at, by_number, station
from tests.test_center_members import db, enable, join
from tests.test_center_spaces import request, slot, space


def delegate(t, choices):
    with db() as conn:
        conn.execute(
            """UPDATE fp.organizations SET operations=jsonb_set(operations,'{facility_intervals}',%s),
            revision=revision+1 WHERE id=%s""",
            (Jsonb(choices), t.org),
        )


def url(t, room=""):
    return "/booking-rules/" + t.site + "/interval" + ("?resource_id=" + room if room else "")


def save(t, minutes, room="", *, previous=None, status=200):
    saved = previous or t.admin("GET", url(t, room))
    version = {key: saved[key] for key in ("contract_revision", "site_revision", "revision")}
    return t.admin("PUT", url(t, room), dict(minutes=minutes, **version), status)


def test_delegation_does_not_open_the_general_policy_editor(trial):
    t = trial
    t.admin("GET", url(t), status=403)
    enable(t)
    ref = space(t)
    t.admin("GET", url(t, ref), status=403)
    delegate(t, [30, 15])
    configure(t, rules(), ref, code=403)
    before = t.admin("GET", url(t, ref))
    assert before["allowed"] == [15, 30] and before["effective"] == 60
    save(t, 60, ref, status=422)
    save(t, 45, ref, status=422)
    assert save(t, 30)["effective"] == 30
    save(t, 15, ref, previous=before, status=409)
    current = save(t, 15, ref)
    assert current["inherited"] == 30 and current["effective"] == 15
    save(t, None, ref, previous=before, status=409)
    assert save(t, None, ref)["effective"] == 30
    assert save(t, None)["effective"] == 60
    assert t.admin("GET", url(t, ref))["effective"] == 60
    with pytest.raises(ValidationError):
        Operations(facility_intervals=[15, 15])
    with pytest.raises(ValidationError):
        Operations(interval=15, weekly=[{"start": 540, "end": 570}] * 7, facility_intervals=[60])


def test_center_interval_inherits_and_allows_only_advertised_starts(trial, monkeypatch):
    t = trial
    enable(t)
    b = join(t)
    ref, other = space(t), space(t, "둘째 방")
    delegate(t, [15, 30])
    save(t, 30)
    change = save(t, 15, ref)
    start = slot(t, monkeypatch)

    def visible():
        return {
            a["id"]: a["booking"]["interval"]
            for a in b.send("GET", "catalog")["resources"]
            if a["kind"] == "room"
        }

    assert visible() == {ref: 15, other: 30}
    for room, step in [(ref, 15), (other, 30)]:
        data = b.send(
            "POST", "slots", dict(resource_id=room, day=center_members.today(start).isoformat())
        )
        starts = [s[0] for s in data["slots"]]
        # The clock is 09:10. A fifteen-minute room opens at 09:15, not 10:00.
        assert starts[0] == start - 3600 + step * 60
        assert start in starts
        assert all(y - x == step * 60 for x, y in zip(starts, starts[1:], strict=False))
    b.send("POST", "applications", request(b, other, start + 900), 422)
    b.send("POST", "applications", dict(request(b, ref, start + 900), ends=start + 1800), 201)
    delegate(t, [30])
    assert visible() == {ref: 30, other: 30}
    save(t, 30, ref, previous=change, status=409)
    save(t, 15, ref, status=422)
    delegate(t, [])
    assert visible() == {ref: 60, other: 60}
    save(t, None, ref, previous=change, status=403)
    at(monkeypatch, start + 900)
    desk = by_number(station(t), b)
    assert "예약 1명" in desk.go("열린방")["detail"]


def test_walk_in_final_confirmation_rechecks_changed_unit(trial, monkeypatch):
    t = trial
    enable(t)
    b = join(t)
    ref = space(t)
    delegate(t, [15, 30])
    save(t, 30)
    save(t, 15, ref)
    start = slot(t, monkeypatch)
    at(monkeypatch, start + 120)
    d = station(t)
    desk = by_number(d, b)
    desk.go("열린방")
    desk.go("10:15까지")
    desk.go("실제 이용자 1명 확인")
    save(t, None, ref)
    page = d.post("desk", desk.args("이용 시작"))
    assert page["action"] != "desk" or not page["page"].get("finished")
    desk = by_number(d, b)
    desk.go("열린방")
    desk.go("10:30까지")
    desk.go("실제 이용자 1명 확인")
    assert desk.go("이용 시작")["finished"]
