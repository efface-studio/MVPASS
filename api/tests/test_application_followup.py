from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

from facepass.security import epoch
from tests.support import ADMIN
from tests.test_applications import (
    action,
    application,
    apply,
    portal,
    public_form,
    resource,
    submit,
)
from tests.test_event_queue import open_queue
from tests.test_forms import enrollment, event
from tests.test_web_members import Browser


def test_public_pause_preserves_receipts_and_reopen(trial):
    t = trial
    key = portal(t)
    path = "/portals/" + t.site
    t.admin("PUT", path + "/listing", {"enabled": True})
    data = public_form(t, key)
    ref = apply(t, "submit", data, 201)
    receipt = {"key": key, "nonce": data["nonce"]}
    paused = t.admin("PUT", path + "/accepting", {"enabled": False})
    assert paused["listed"] and paused["paused"] and paused["key"] == key
    assert apply(t, "catalog", {"key": key})["paused"]
    apply(t, "submit", public_form(t, key), 409)
    assert apply(t, "receipt", receipt)["id"] == ref["id"]
    assert apply(t, "cancel", receipt)["state"] == "canceled"
    submit(t, application(t))
    t.admin("PUT", path + "/accepting", {"enabled": False}, 409)
    hidden = t.admin("PUT", path + "/listing", {"enabled": False})
    assert hidden["paused"] and not hidden["listed"]
    assert t.admin("PUT", path + "/accepting", {"enabled": True})["key"] == key
    apply(t, "submit", public_form(t, key), 201)
    portal(t)
    apply(t, "receipt", receipt, 404)


def test_decision_uses_fixed_public_guidance_and_erases_contact(trial):
    t = trial
    key = portal(t)
    data = public_form(t, key, "item", resource(t, "item"))
    row = apply(t, "submit", data, 201)
    path = f"/applications/{t.site}/{row['id']}"
    t.admin("POST", path + "/action", {"action": "decline", "reason": data["contact"]["name"]}, 422)
    t.admin("POST", path + "/action", {"action": "approve", "reason": "capacity"}, 422)
    result = t.admin("POST", path + "/action", {"action": "decline", "reason": "capacity"})
    receipt = apply(t, "receipt", {"key": key, "nonce": data["nonce"]})
    assert receipt["decision"] == result["decision"] and "수량" in receipt["decision"]
    assert data["contact"]["name"] not in str(receipt)
    assert t.admin("GET", "/applications?state=declined")["items"][0]["name"] is None
    apply(t, "receipt", {"key": key, "nonce": "0" * 64}, 404)
    account = Browser(t).active()
    draft = application(t, "room", resource(t))
    draft.pop("site_id")
    entry = account.send("POST", "applications", draft, 201)
    t.admin(
        "POST",
        f"/applications/{t.site}/{entry['id']}/action",
        {"action": "decline", "reason": "incomplete"},
    )
    assert "보완" in account.send("GET", "applications")["items"][0]["decision"]
    assert not Browser(t, "other").active().send("GET", "applications")["items"]


def test_waitlist_inbox_belongs_to_one_member_and_staff_followup_is_separate(trial):
    t = trial
    e = open_queue(t)
    key = portal(t)
    first = apply(t, "submit", {"key": key, **enrollment(t, e)}, 201)
    member = Browser(t).active()
    draft = {**enrollment(t, e), "wait": True}
    draft["contact"]["name"] = member.profile["name"]
    queued = member.send("POST", "applications", draft, 201)
    visitor = apply(t, "submit", {"key": key, "wait": True, **enrollment(t, e)}, 201)
    assert member.send("GET", "promotions")["items"] == []
    action(t, first["id"], "cancel")
    notice = member.send("GET", "promotions")["items"]
    assert len(notice) == 1 and notice[0]["id"] == queued["id"]
    assert "contact" not in str(notice)
    others = Browser(t, "second").active()
    assert not others.send("GET", "promotions")["items"]
    seen = "promotions/" + queued["id"] + "/seen"
    others.send("POST", seen, expect=404)
    member.login()
    pending = "/applications?reminders=true"
    assert t.admin("GET", pending)["items"][0]["notification"] == "member"
    for _ in range(2):
        member.send("POST", seen, expect=204)
    assert not member.send("GET", "promotions")["items"]
    assert t.admin("GET", pending)["total"] == 0
    member.send("POST", "applications/" + queued["id"] + "/cancel")
    row = t.admin("GET", pending)["items"][0]
    assert t.admin("GET", "/menu-counts")["applications"] == 1
    assert row["notification"] == "desk" and row["id"] == visitor["id"]
    t.admin("POST", f"/applications/{t.site}/{row['id']}/follow-up", {}, 204)
    assert t.admin("GET", "/menu-counts")["applications"] == 0
    assert t.admin("GET", pending)["total"] == 0
    assert not member.send("GET", "promotions")["items"]


def test_weekly_exclusions_duplicate_prevention_and_independent_edits(trial):
    t = trial
    example = event(t)
    spec = {
        **example,
        "revision": 0,
        "starts": example["starts"] + 86400,
        "ends": example["ends"] + 86400,
    }
    spec.pop("id")
    day = datetime.fromtimestamp(spec["starts"], ZoneInfo("Asia/Seoul")).date()
    payload = {
        "event": spec,
        "until": str(day + timedelta(days=21)),
        "exclude": [str(day + timedelta(days=7))],
    }
    t.admin("POST", "/events/weekly", {**payload, "exclude": [str(day + timedelta(days=1))]}, 422)
    t.admin("POST", "/events/weekly", {**payload, "until": str(day + timedelta(days=366))}, 422)

    def run(_):
        return t.http.post(ADMIN + "/events/weekly", json=payload).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(run, [1, 2])) == [201, 409]
    url = "/events?site_id=" + t.site
    events = [e for e in t.admin("GET", url) if e["id"] != example["id"]]
    assert sorted(e["starts"] - spec["starts"] for e in events) == [0, 14 * 86400, 21 * 86400]
    assert all(e["attended"] == e["registered"] == 0 for e in events)
    target = min(events, key=lambda e: e["starts"])
    t.admin(
        "PUT",
        "/events/" + target["id"],
        {**spec, "name": "변경된 회차", "revision": target["revision"]},
    )
    assert sum(e["name"] == spec["name"] for e in t.admin("GET", url)) == 3


def test_batch_capacity_duplicate_stale_and_foreign_targets(trial):
    t = trial
    room = resource(t)
    start = epoch()
    refs = [submit(t, application(t, "room", room, 4, start, start + 3600)) for _ in range(3)]
    action(t, refs.pop(), "decline")
    other = t.admin("POST", "/sites", {"name": "다른 지점"}, 201)["id"]
    foreign = submit(t, {**application(t, "room", resource(t, site=other)), "site_id": other})
    stale = submit(t, application(t, "room", room, 1, start + 4200, start + 7200))
    item = submit(t, application(t, "item", resource(t, "item")))
    ids = refs + [foreign, item, str(uuid4()), refs[0]]
    targets = [{"id": k, "version": 1} for k in ids] + [{"id": stale, "version": 2}]
    path = f"/applications/{t.site}/approve-batch"
    body = {"kind": "room", "rows": targets}
    assert t.admin("POST", path, body) == {"approved": 1, "held": 1, "duplicate": 1, "skipped": 4}
    assert t.admin("POST", path, body) == {"approved": 0, "held": 1, "duplicate": 1, "skipped": 5}
    assert t.admin("GET", "/applications?site_id=" + other)["items"][0]["state"] == "pending"
    t.admin("POST", path, {**body, "rows": targets * 8}, 422)
    t.admin("POST", path, {**body, "kind": "visitor"}, 422)
