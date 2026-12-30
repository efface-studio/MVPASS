"""Operational deadlines and the application list must refer to the same scoped row."""

import secrets
from uuid import UUID

from facepass import application_work, applications, menu_counts
from facepass.manage import create_admin
from facepass.security import epoch
from tests.test_applications import action, application, apply, portal, resource, submit
from tests.test_event_queue import open_queue
from tests.test_forms import enrollment
from tests.test_rental_rules import configure, loan, policy


def test_work_deadlines_and_resolution(trial, monkeypatch):
    t = trial
    now = epoch()
    for dep in (applications, application_work, menu_counts):
        monkeypatch.setattr(dep, "epoch", lambda: now)
    view = "/application-work"
    assert t.admin("GET", view)["items"] == []
    key = portal(t)
    first = resource(t, "item", 1, "노트북")
    second = resource(t, "item", 1, "삼각대")
    configure(t, first, policy(pickup_minutes=5))
    configure(
        t, second, policy(duration_minutes=31, self_service=True, conditions={"overdue_grace": 5})
    )
    due = apply(t, "submit", loan(t, key, second), 201)
    pickup = apply(t, "submit", loan(t, key, first), 201)
    assert t.admin("GET", view)["total"] == 1
    now += 60
    notice = t.admin("GET", view)
    assert [item["topic"] for item in notice["items"]] == ["pickup", "due"]
    assert notice["items"][0]["id"] == pickup["id"]
    assert notice["items"][0]["deadline"] == pickup["pickup_until"]
    assert not (
        {"contact_box", "name", "phone", "member_user", "receipt_hash"} & notice["items"][0].keys()
    )
    assert t.admin("GET", view + "?offset=1&limit=1")["items"][0]["id"] == due["id"]
    assert t.admin("GET", view + "?topic=pickup")["total"] == 1
    now = pickup["pickup_until"]
    assert t.admin("GET", view + "?topic=pickup")["total"] == 0
    assert t.admin("GET", view + "?topic=missed")["items"][0]["id"] == pickup["id"]
    action(t, pickup["id"], "start", 409)
    now = due["ends"] + 299
    assert t.admin("GET", view + "?topic=late")["total"] == 0
    assert t.admin("GET", "/menu-counts")["applications"] == 0
    now += 1
    assert t.admin("GET", view)["items"][0]["topic"] == "late"
    assert t.admin("GET", "/menu-counts")["applications"] == 1
    action(t, due["id"], "finish")
    assert t.admin("GET", "/menu-counts")["applications"] == 0
    assert t.admin("GET", view + "?topic=late")["total"] == 0
    now = pickup["pickup_until"] + 86400
    assert t.admin("GET", view)["total"] == 0


def test_work_exact_receipt_role_and_concurrent_edit(trial):
    t = trial
    other = t.admin("POST", "/sites", {"name": "분관"}, 201)["id"]
    key = portal(t, other)
    ref = resource(t, site=other)
    body = application(t, "room", ref)
    body.pop("site_id")
    other_ref = apply(t, "submit", {"key": key, **body}, 201)["id"]
    room = resource(t)
    local = submit(t, application(t, "room", room))
    view = "/application-work"
    assert t.admin("GET", view)["total"] == 2
    assert t.admin("GET", "/menu-counts")["applications"] == 2
    assert t.admin("GET", "/menu-counts?site_id=" + t.site)["applications"] == 1
    assert t.admin("GET", view + "?site_id=" + t.site)["total"] == 1
    row = t.admin("GET", "/applications?ref=" + local)["items"][0]
    change = f"/applications/{t.site}/{local}/action"
    t.admin("POST", change, {"action": "approve", "version": row["version"]})
    assert t.admin("GET", "/menu-counts")["applications"] == 1
    t.admin("POST", change, {"action": "start", "version": row["version"]}, 409)
    assert t.admin("GET", view + "?topic=entry")["items"][0]["id"] == local
    password = secrets.token_urlsafe(20)
    create_admin(t.slug, "operator", password, "manager", UUID(t.site))
    t.login("operator", password)
    visible = t.admin("GET", view)
    assert visible["total"] == 1 and other_ref not in str(visible)
    assert t.admin("GET", "/applications?ref=" + other_ref)["items"] == []
    t.admin("GET", view + "?site_id=" + other, status=403)
    assert t.admin("GET", "/menu-counts")["applications"] == 0
    t.admin("GET", "/menu-counts?site_id=" + other, status=403)
    action(t, local, "start")
    assert t.admin("GET", view)["total"] == 0
    create_admin(t.slug, "viewer", password, "auditor", UUID(other))
    t.login("viewer", password)
    assert t.admin("GET", "/menu-counts") == {}


def test_event_queue_is_not_staff_review(trial):
    t = trial
    key = portal(t)
    e = open_queue(t)
    apply(t, "submit", {"key": key, **enrollment(t, e)}, 201)
    apply(t, "submit", {"key": key, **enrollment(t, e), "wait": True}, 201)
    assert t.admin("GET", "/application-work")["total"] == 0
    assert t.admin("GET", "/menu-counts")["applications"] == 0
