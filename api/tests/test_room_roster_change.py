from uuid import UUID

from facepass import resource_changes
from facepass.db import bind
from tests.test_applications import apply, portal, resource
from tests.test_resource_policies import adjust
from tests.test_room_party import confirm, contact, reservation, room_config
from tests.test_web_members import Browser


def party(*people):
    return dict(entries=list(people), confirmed=True)


def guest(name):
    return {"role": "adult", "name": name}


def test_edit_deadline_and_office_override_do_not_reopen_booking(trial, monkeypatch):
    t = trial
    ref = resource(t)
    key = portal(t)
    room_config(t, ref, {"mode": "simple", "allow_updates": True, "change_notice": 120})
    original = reservation(t, key, ref, guest("최초 명단"))
    record = apply(t, "submit", original, 201)
    assert record["roster_until"] == original["starts"] - 7200
    latest = party(guest("변경할 명단"))
    adjust(t, original, "roster", expect=422, roster=latest, quantity=2)
    adjust(t, original, "roster", expect=422, roster=party(guest("자료"), guest("추가")))
    adjust(t, original, "roster", expect=422, roster=dict(latest, confirmed=False))
    accept = adjust(t, original, "roster", roster=latest)
    assert accept["version"] == 2 and accept["state"] == record["state"]
    assert "변경할 명단" not in str(accept)
    assert contact(t, record)["companions"][0]["name"] == "변경할 명단"
    assert record["starts"] == accept["starts"] and record["quantity"] == accept["quantity"]
    adjust(t, original, "roster", expect=409, roster=latest)
    monkeypatch.setattr(resource_changes, "epoch", lambda: record["roster_until"])
    adjust(t, original, "roster", version=2, expect=409, roster=latest)
    path = f"/applications/{t.site}/{record['id']}/adjust"
    data = {"version": 2, "action": "roster", "roster": party(guest("직원 확인"))}
    assert t.admin("POST", path, data)["version"] == 3
    assert contact(t, record)["companions"][0]["name"] == "직원 확인"
    monkeypatch.setattr(resource_changes, "epoch", lambda: record["starts"])
    t.admin("POST", path, {**data, "version": 3}, 409)


def test_overlap_and_token_rollback_across_rooms(trial):
    t = trial
    key = portal(t)
    first = resource(t)
    second = resource(t, name="연습실 2")
    third = resource(t, name="열린 방")
    b = Browser(t).active()
    settings = {"mode": "mixed", "allow_updates": True}
    for r in (first, second):
        room_config(t, r, settings)
    room_config(t, third, {"mode": "simple"})
    joined = reservation(t, key, first, confirm(b, first))
    apply(t, "submit", joined, 201)
    current = reservation(t, key, second, guest("원래 신청자"))
    row = apply(t, "submit", current, 201)
    use = party(confirm(b, second))
    adjust(t, current, "roster", roster=use, expect=409)
    assert contact(t, row)["companions"][0]["name"] == "원래 신청자"
    b.send("POST", "applications", reservation(t, None, third), 409)
    adjust(t, joined, "roster", roster=party(guest("대체 참여")))
    assert adjust(t, current, "roster", roster=use)["version"] == 2
    with t.http.app.state.pool.connection() as db:
        bind(db, UUID(t.org), UUID(t.site))
        result = db.execute(
            "SELECT application_id FROM room_members WHERE user_id=%s", (b.person,)
        ).fetchall()
        assert [r["application_id"] for r in result] == [UUID(row["id"])]
    b.send("POST", "applications", reservation(t, None, third, hour=11), 201)


def test_owner_only_and_changed_policy(trial):
    t = trial
    ref = resource(t)
    b = Browser(t).active()
    room_config(t, ref, {"mode": "simple", "allow_updates": True})
    current = b.send("POST", "applications", reservation(t, None, ref, guest("자료")), 201)
    path = "applications/" + current["id"] + "/adjust"
    body = {"version": 1, "action": "roster", "roster": party(guest("수정인"))}
    stranger = Browser(t, "stranger").active()
    stranger.send("POST", path, body, 404)
    b.login()
    room_config(t, ref, {"mode": "members", "allow_updates": True}, revision=1)
    b.send("POST", path, body, 409)
    assert contact(t, current)["companions"][0]["name"] == "자료"


def test_disabling_edits_and_channel_mix(trial):
    t = trial
    key = portal(t)
    ref = resource(t)
    room_config(t, ref, {"mode": "simple"})
    draft = reservation(t, key, ref, guest("원래 명단"))
    created = apply(t, "submit", draft, 201)
    assert "roster" not in created
    adjust(t, draft, "roster", roster=party(guest("바꿀 명단")), expect=409)
    adjust(t, draft, "start", roster=party(guest("바꿀 명단")), expect=422)
    adjust(t, draft, "roster", expect=422)
