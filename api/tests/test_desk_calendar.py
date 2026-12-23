"""Touch calendars are optional for older terminals and are never trusted at submit time."""

from facepass import applications, booking_rules, desk_applications
from tests.test_applications import action, resource
from tests.test_booking_rules import BASE, DAY, HOUR, configure, rules
from tests.test_desk import CONTACT, Desk, station


def begin(t, monkeypatch, *, settings=True, kind="room", count=1):
    for mod in (applications, booking_rules, desk_applications):
        monkeypatch.setattr(mod, "epoch", lambda: BASE + 8 * HOUR + 60)
    ref = resource(t, kind, units=2, name="연습실" if kind == "room" else "마이크")
    if settings:
        configure(t, rules(advance_days=20), ref)
    desk = Desk(station(t))
    desk.go("장소 대관" if kind == "room" else "물품 대여")
    setup = desk.go("연습실" if kind == "room" else "마이크")
    assert setup["actions"] and setup["picker"]
    req = desk.args(quantity=str(count), minutes="60")
    req["command"] = setup["picker"]
    return desk, req


def slots(desk, req):
    result = desk.d.post("desk", req)
    assert result["action"] == "desk", result.get("reason")
    return result["page"]["calendar"]


def select(desk, schedule, minute, day=DAY.day):
    return desk.d.post(
        "desk", dict(desk.args(minute=str(minute), day=str(day)), command=schedule["confirm"])
    )


def test_month_closing_hours_breaks_and_race(trial, monkeypatch):
    desk, req = begin(trial, monkeypatch)
    matrix = slots(desk, req)
    assert matrix["previous"] == "" and len(matrix["slots"]) == 31 and matrix["next"]
    assert all("1" not in mask for mask in matrix["slots"][:20])
    assert matrix["slots"][20][:9] == "011000001"
    assert matrix["slots"][26] == ""
    assert "비공개" not in str(matrix)
    for day, minute in [
        (21, 540),
        (21, 570 + 1),
        (21, 660),
        (27, 600),
        (20, 600),
        (21, 1080),
        (21, 1410),
        (32, 780),
    ]:
        assert select(desk, matrix, minute, day)["action"] == "rejected"
    jan = slots(desk, dict(desk.args(), command=matrix["next"]))
    assert jan["month"] == 1 and jan["year"] == 2027 and jan["previous"] and not jan["next"]
    assert "1" in jan["slots"][0]
    assert not any("1" in day for day in jan["slots"][10:])
    form = select(desk, matrix, 570)
    assert form["action"] == "desk"
    desk.page = form["page"]
    assert desk.go("신청하기", **CONTACT)["title"] == "신청 확정"
    assert select(desk, matrix, 570)["action"] == "rejected"
    assert slots(desk, dict(req, request_id=desk.args()["request_id"]))["slots"][20][1:3] == "00"


def test_unconfigured_inventory_excludes_fully_reserved_items(trial, monkeypatch):
    desk, req = begin(trial, monkeypatch, settings=False, kind="item", count=2)
    matrix = slots(desk, req)
    assert matrix["interval"] == 10 and matrix["offsets"][20] == 0
    assert matrix["slots"][20][48:50] == "01"
    assert select(desk, matrix, 480)["action"] == "rejected"
    form = select(desk, matrix, 490)
    assert form["action"] == "desk"
    desk.page = form["page"]
    desk.go("신청하기", **CONTACT)
    # An unapproved request does not hold inventory under the default rules.
    assert select(desk, matrix, 500)["action"] == "desk"
    action(trial, trial.admin("GET", "/applications")["items"][0]["id"], "approve")
    assert select(desk, matrix, 500)["action"] == "rejected"
    assert select(desk, matrix, 550)["action"] == "desk"


def test_no_policy_hides_past_starts_and_respects_member_count(trial, monkeypatch):
    desk, req = begin(trial, monkeypatch, settings=False)
    matrix = slots(desk, req)
    assert "1" not in matrix["slots"][20][:49]
    assert select(desk, matrix, 490)["action"] == "desk"
    req.update(desk.args(quantity="3", minutes="60") | {"command": req["command"]})
    assert desk.d.post("desk", req)["action"] == "rejected"
