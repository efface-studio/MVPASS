from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from secrets import token_hex

from facepass import applications, booking_rules, center_admin, center_members, members
from facepass.security import epoch
from facepass.timetable import midnight
from tests.test_applications import apply, portal, submit
from tests.test_booking_rules import configure, rules
from tests.test_center_members import child, db, enable, join


def space(t, title="열린방", hours=3, capacity=1, site=None):
    return t.admin(
        "POST",
        "/resources",
        {
            "site_id": site or t.site,
            "name": title,
            "units": capacity,
            "kind": "room",
            "center": {"category": "연습실", "max_hours": hours},
        },
        201,
    )["id"]


def slot(t, patch):
    today = center_members.today(epoch())
    day = today + timedelta(days=(7 - today.weekday()) % 7 or 7)
    start = midnight(day) + 10 * 3600
    clock(patch, start - 3000)
    return start


def clock(patch, now):
    for module in (applications, booking_rules, center_admin):
        patch.setattr(module, "epoch", lambda: now)


def request(b, ref, start, hours=1, guests=None):
    guests = guests or []
    return dict(
        nonce=token_hex(32),
        kind="room",
        resource_id=ref,
        quantity=1 + len(guests),
        starts=start,
        ends=start + hours * 3600,
        contact={"name": b.profile["name"]},
        consent=applications.VERSION,
        party={"companions": guests},
    )


def test_center_rules_apply_to_all_channels_and_closures(trial, monkeypatch):
    t = trial
    enable(t)
    b = join(t)
    r = space(t, hours=2)
    start = slot(t, monkeypatch)
    base = "/center/" + t.site + "/blocks"
    configure(t, rules(), code=403)
    assets = b.send("GET", "catalog")["resources"]
    assert assets[0]["center"] == {"category": "연습실", "max_hours": 2}
    assert assets[0]["booking"]["maximum"] == 120 and assets[0]["booking"]["automatic"]
    b.send("POST", "applications", request(b, r, start - 3600), 422)
    b.send("POST", "applications", request(b, r, start, 3), 422)
    data = request(b, r, start)
    submit(t, {**data, "site_id": t.site}, 403)
    key = portal(t)
    apply(t, "submit", {**data, "key": key}, 403)
    b.send("POST", "applications", dict(data, party=None), 422)
    block = dict(resource_id=r, starts=start, ends=start + 3600, reason="club", detail="내부 메모")
    blocked = t.admin("POST", base, block, 201)
    assert t.admin("GET", base)[0]["id"] == blocked["id"]
    t.admin("POST", base, dict(block, reason="festival"), 409)
    b.send("POST", "applications", data, 409)
    query = {"resource_id": r, "day": center_members.today(start).isoformat(), "quantity": 8}
    times = b.send("POST", "slots", query)
    assert all(a != start for a, _ in times["slots"]) and "내부" not in str(times)
    t.admin("DELETE", base + "/" + blocked["id"], status=204)
    assert b.send("POST", "slots", query)["slots"][0] == [start, start + 7200]
    res = b.send("POST", "applications", data, 201)
    assert res["state"] == "approved" and b.send("POST", "applications", data, 201) == res
    b.send("POST", "applications", request(b, r, start), 409)
    t.admin("POST", base, dict(block, reason="rental"), 409)
    b.send("POST", "applications/" + res["id"] + "/cancel")
    assert b.send("POST", "applications", request(b, r, start), 201)["state"] == "approved"


def test_booking_roster_validation_and_no_approval_or_occupancy_bypass(trial, monkeypatch):
    t = trial
    enable(t)
    friend = join(t, "partner", "박동행")
    child(t).signup()
    b = join(t, "leader")
    r = space(t)
    start = slot(t, monkeypatch)
    companion = {"name": "박동행", "number": friend.number}
    confirmation = b.send("POST", "party", dict(companions=[companion]))
    assert (
        len(confirmation["attendees"]) == 2
        and friend.number not in str(confirmation)
        and "박동행" not in str(confirmation)
    )
    b.send("POST", "party", dict(companions=[dict(companion, name="오입력")]), 409)
    for guests, code in [
        ([dict(companion, name="허위정보")], 409),
        ([dict(companion, number="00000999")], 409),
        ([dict(companion, number=b.number, name=b.profile["name"])], 422),
        ([companion, companion], 422),
    ]:
        b.send("POST", "applications", request(b, r, start, guests=guests), code)
    approved = b.send("POST", "applications", request(b, r, start, guests=[companion]), 201)
    assert approved["quantity"] == 2 and approved["state"] == "approved"
    another = space(t, "공간 B")
    b.send("POST", "applications", request(b, another, start), 409)
    for action in ("start", "approve", "decline"):
        t.admin("POST", f"/applications/{t.site}/{approved['id']}/action", {"action": action}, 409)
    with db() as conn:
        assert (
            conn.execute(
                "SELECT count(*) FROM fp.center_participants WHERE org_id=%s AND NOT actual",
                (t.org,),
            ).fetchone()[0]
            == 2
        )
        assert (
            conn.execute(
                "SELECT count(*) FROM fp.center_participants WHERE org_id=%s AND actual", (t.org,)
            ).fetchone()[0]
            == 0
        )
    monkeypatch.setattr(members, "epoch", lambda: start + 599)
    b.login()
    clock(monkeypatch, start + 599)
    assert b.send("GET", "applications")["items"][0]["state"] == "approved"
    monkeypatch.setattr(members, "epoch", lambda: start + 600)
    clock(monkeypatch, start + 600)
    assert b.send("GET", "applications")["items"][0]["state"] == "expired"


def test_center_duplicate_reservations_are_serialized(trial, monkeypatch):
    t = trial
    enable(t)
    b = join(t)
    refs = [space(t, "첫 공간"), space(t, "옆 공간")]
    start = slot(t, monkeypatch)

    def make(ref):
        return t.http.post(
            "/v1/member/applications", json=request(b, ref, start), headers=b.headers
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(make, refs)) == [201, 409]
