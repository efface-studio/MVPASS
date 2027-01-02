"""Exercise the same contracts on anonymous, member and staff submission paths."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError

from facepass import room_party
from facepass.db import bind
from facepass.members import COOKIE
from facepass.resource_policy import KST
from facepass.security import epoch
from facepass.timetable import midnight
from tests.test_applications import action, apply, portal, public_form, resource
from tests.test_booking_rules import HOUR, configure, rules
from tests.test_web_members import Browser, options


def room_config(t, ref, roster, conditions=None, revision=0, code=200):
    configure(
        t,
        rules(
            weekly=[{"start": 480, "end": 1140}] * 7,
            blocks=[],
            roster=roster,
            conditions=conditions or {},
        ),
        ref,
        revision=revision,
        code=code,
    )


def reservation(t, key, ref, *entries, hour=10):
    start = midnight(datetime.fromtimestamp(epoch(), KST).date() + timedelta(days=1)) + hour * HOUR
    d = {
        **public_form(t, key, "room", ref),
        "starts": start,
        "ends": start + HOUR,
        "quantity": len(entries) + 1,
    }
    if entries:
        d["roster"] = {"entries": list(entries), "confirmed": True}
    if not key:
        d.pop("key")
    return d


def confirm(b, ref, role="adult", quota=False):
    issued = b.send(
        "POST",
        "companion-pass",
        {"resource_id": ref, "role": role, "agree": True, "count_quota": quota},
    )
    assert len(issued["code"]) == 12 and issued["code"].isdigit()
    assert epoch() < issued["expires_at"] <= epoch() + 900
    return {"role": role, "code": issued["code"]}


def contact(t, created):
    return t.admin("POST", f"/applications/{t.site}/{created['id']}/contact")


def test_roles_count_and_fields_are_enforced(trial):
    t = trial
    ref = resource(t, units=20)
    key = portal(t)
    room_config(t, ref, {"mode": "simple", "maximum": 11, "youth_per_leader": 8})
    youths = [{"role": "youth", "band": "7-12"}] * 9
    leader = {"role": "leader", "name": "가상 인솔자", "phone": "01000001234"}
    full = reservation(t, key, ref, *youths, leader, leader)
    assert "2명" in apply(t, "submit", reservation(t, key, ref, *youths, leader), 422)["detail"]
    apply(t, "submit", {**full, "quantity": 11}, 422)
    apply(t, "submit", {**full, "roster": {**full["roster"], "confirmed": False}}, 422)
    apply(t, "slots", {"key": key, "resource_id": ref, "quantity": 13}, 422)
    for invalid in (
        {"role": "adult"},
        {"role": "adult", "name": "  "},
        {"role": "adult", "name": "가상", "band": "25+"},
        {"role": "adult", "code": "123456000000"},
        {**leader, "phone": "123"},
    ):
        apply(t, "submit", reservation(t, key, ref, invalid), 422)
    created = apply(t, "submit", full, 201)
    assert "companions" not in created and leader["phone"] not in str(created)
    assert contact(t, created)["companions"] == [
        {**item, "member": False} for item in [*youths, leader, leader]
    ]
    one = apply(t, "submit", reservation(t, key, ref, hour=11), 201)
    assert "companions" not in contact(t, one)
    room_config(t, ref, None, revision=1)
    apply(t, "submit", reservation(t, key, ref, leader, hour=12), 422)


@pytest.mark.parametrize(
    "bad",
    [
        {"maximum": 0},
        {"member_leaders": True},
        {"adult": ["name", "name"]},
        {"count_quota": True},
        {"change_notice": 10},
        {"youth": ["identity"]},
    ],
)
def test_invalid_options(bad):
    with pytest.raises(ValidationError):
        room_party.Policy(mode="simple", **bad)


def test_member_pass_session_room_role_privacy_and_single_use(trial):
    t = trial
    ref = resource(t)
    other = resource(t, name="열린 방")
    base = resource(t, name="간편 방")
    key = portal(t)
    b = Browser(t).active()
    room_config(t, ref, {"mode": "mixed", "member_leaders": True})
    room_config(t, other, {"mode": "members"})
    room_config(t, base, {"mode": "simple"})
    options(t, False, False)
    assert {r["id"] for r in b.send("GET", "companion-rooms")["items"]} == {ref, other}
    b.send(
        "POST",
        "companion-pass",
        {"resource_id": ref, "role": "adult", "count_quota": False, "agree": False},
        422,
    )
    b.send(
        "POST",
        "companion-pass",
        {"resource_id": base, "role": "adult", "count_quota": False, "agree": True},
        409,
    )
    old = confirm(b, ref)
    b.send("DELETE", "companion-pass/" + ref, expect=204)
    apply(t, "submit", reservation(t, key, ref, old), 422)
    old = confirm(b, ref)
    live = confirm(b, ref, "leader")
    with t.http.app.state.pool.connection() as db:
        query = "SELECT 1 FROM room_invitations WHERE resource_id=%s"
        bind(db, UUID(t.org), UUID(t.site))
        assert db.execute(query, (ref,)).fetchone()
        for org, site in ((uuid4(), None), (UUID(t.org), uuid4())):
            bind(db, org, site)
            assert not db.execute(query, (ref,)).fetchone()
    guest = {"role": "adult", "name": "동반 신청"}
    for invalid in (
        old,
        {**live, "role": "adult"},
        {**live, "name": "가상"},
        {"role": "leader", "name": "가상", "phone": "01012340000"},
    ):
        apply(t, "submit", reservation(t, key, ref, invalid), 422)
    apply(t, "submit", reservation(t, key, other, live), 422)
    apply(t, "submit", reservation(t, key, other, guest), 422)
    apply(t, "submit", reservation(t, key, ref, live, live), 422)
    form = reservation(t, key, ref, guest, live)
    result = apply(t, "submit", form, 201)
    assert apply(t, "submit", form, 201)["id"] == result["id"]
    apply(t, "submit", reservation(t, key, ref, live, hour=12), 422)
    revealed = contact(t, result)
    assert revealed["companions"] == [
        dict(guest, member=False),
        dict(role="leader", name=b.profile["name"], member=True),
    ]
    assert live["code"] not in str((revealed, result))
    with t.http.app.state.pool.connection() as db:
        bind(db, UUID(t.org), UUID(t.site))
        assert db.execute(
            "SELECT user_id FROM room_members WHERE application_id=%s", (result["id"],)
        ).fetchone()["user_id"] == UUID(b.person)
        for org, site in ((uuid4(), None), (UUID(t.org), uuid4())):
            bind(db, org, site)
            assert not db.execute(
                "SELECT FROM room_members WHERE application_id=%s", (result["id"],)
            ).fetchone()
    action(t, result["id"], "cancel")
    with t.http.app.state.pool.connection() as db:
        bind(db, UUID(t.org), UUID(t.site))
        db.execute("UPDATE applications SET contact_box=NULL WHERE id=%s", (result["id"],))
        assert not db.execute(
            "SELECT FROM room_members WHERE application_id=%s", (result["id"],)
        ).fetchone()


def test_policy_change_invalidates_unspent_permissions(trial):
    t = trial
    ref = resource(t)
    b = Browser(t).active()
    key = portal(t)
    room_config(t, ref, {"mode": "members"})
    entry = confirm(b, ref)
    room_config(t, ref, {"mode": "members", "count_quota": True}, revision=1)
    b.send(
        "POST",
        "companion-pass",
        {"resource_id": ref, "role": "adult", "agree": True, "count_quota": False},
        409,
    )
    apply(t, "submit", reservation(t, key, ref, entry), 422)
    apply(t, "submit", reservation(t, key, ref, confirm(b, ref, quota=True)), 201)


def test_consumption_is_atomic_under_failure_and_race(trial):
    t = trial
    ref = resource(t)
    key = portal(t)
    b = Browser(t).active()
    room_config(t, ref, {"mode": "members"})
    entry = confirm(b, ref)
    b.send("POST", "applications", reservation(t, None, ref, entry), 422)
    apply(t, "submit", reservation(t, key, ref), 201)
    apply(t, "submit", reservation(t, key, ref, entry), 409)

    def race(hour):
        return t.http.post(
            "/v1/apply/submit", json=reservation(t, key, ref, entry, hour=hour)
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(race, [12, 13])) == [201, 422]
    expired = confirm(b, ref)
    b.send("POST", "logout", expect=204)
    apply(t, "submit", reservation(t, key, ref, expired, hour=14), 422)


def test_member_companion_may_also_consume_site_quota(trial):
    t = trial
    ref = resource(t)
    other = resource(t, name="다른 방")
    guest = Browser(t, "guest-1").active()
    opts = {"audience": "members", "quota": {"scope": "site", "weekly": 1}}
    room_config(t, ref, {"mode": "members", "count_quota": True}, opts)
    room_config(t, other, None, opts)
    entry = confirm(guest, ref, quota=True)
    t.http.cookies.delete(COOKIE)  # the applicant uses a different browser
    owner = Browser(t, "owner-1").active()
    owner.send("POST", "applications", reservation(t, None, ref, entry), 201)
    guest.login()
    guest.send("POST", "applications", reservation(t, None, other, hour=13), 409)
    replacement = confirm(guest, ref, quota=True)
    t.http.cookies.delete(COOKIE)
    owner2 = Browser(t, "owner-2").active()
    owner2.send("POST", "applications", reservation(t, None, ref, replacement, hour=14), 409)
