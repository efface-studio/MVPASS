import secrets
from datetime import datetime
from io import BytesIO
from uuid import UUID
from zipfile import ZipFile

from facepass import call_history, device
from facepass.manage import create_admin, verify_logs
from facepass.schema import HELP_LIFETIME
from facepass.security import epoch
from facepass.visits import KST
from tests.support import ADMIN, Trial


def test_original_and_adjustments_and_daily_totals(trial, monkeypatch):
    t = trial
    basic = dict(site_id=t.site, user_id=t.person, confirmed=True)
    t.admin("POST", "/visits", basic, 201)
    [first] = t.admin("GET", "/visits")["items"]
    path = f"/visits/{first['id']}/changes"
    void = dict(revision=0, action="void", reason="대상 선택 오류")
    t.admin("POST", path, {**void, "reason": " "}, 422)
    t.admin("POST", path, void, 204)
    t.admin("POST", path, void, 409)
    assert t.admin("GET", "/dashboard")["attendance"] == 0
    assert t.admin("GET", "/visits")["items"] == []
    [deleted] = t.admin("GET", "/visits?voided=true")["items"]
    assert deleted["id"] == first["id"] and deleted["revision"] == 1
    with ZipFile(BytesIO(t.http.get(ADMIN + "/visits.xlsx?voided=true").content)) as archive:
        assert "취소됨" in archive.read("xl/sharedStrings.xml").decode()
    restore = dict(revision=1, action="restore", reason="본인 재확인")
    t.admin("POST", path, restore, 204)
    assert t.admin("GET", "/dashboard")["attendance"] == 1
    changes = t.admin("GET", path)["items"]
    assert [c["action"] for c in changes] == ["void", "restore"]
    assert changes[0]["handler"] == "owner"
    t.admin("POST", path, {**void, "revision": 2}, 204)
    t.admin("POST", "/visits", basic, 201)
    t.admin("POST", path, {**restore, "revision": 3}, 409)
    assert t.admin("GET", "/visits")["total"] == 1
    assert t.admin("GET", path)["revision"] == 3
    monkeypatch.setattr(type(t.cfg), "load", staticmethod(lambda: t.cfg))
    verify_logs(t.slug)
    other = Trial(t.http, t.cfg, t.authority)
    other.admin("GET", path, status=404)
    other.admin("POST", path, restore, 404)


def test_backfill_uses_the_actual_day_and_access_window(trial):
    t = trial
    now = epoch()
    actual = now - 86400
    basic = dict(site_id=t.site, user_id=t.person, confirmed=True, moment=actual)
    t.admin("POST", "/visits", basic, 422)
    basic["reason"] = "단말 점검"
    t.admin("POST", "/visits", basic, 409)
    t.admin(
        "PUT",
        f"/people/{t.person}/sites/{t.site}",
        {**t.permission, "starts": now - 10 * 86400},
        204,
    )
    t.admin("POST", "/visits", {**basic, "moment": now - 8 * 86400}, 409)
    t.admin("POST", "/visits", {**basic, "moment": now + 900}, 409)
    t.admin("POST", "/visits", basic, 201)
    t.admin("POST", "/visits", basic, 409)
    day = datetime.fromtimestamp(actual, KST).date()
    [item] = t.admin("GET", f"/visits?day={day}")["items"]
    assert item["moment"] == actual and item["late"]
    assert t.admin("GET", "/dashboard")["attendance"] == 0
    path = f"/visits/{item['id']}/changes"
    [source] = t.admin("GET", path)["items"]
    assert source["reason"] == "단말 점검" and source["changed_at"] >= now
    password = secrets.token_urlsafe(30)
    create_admin(t.slug, "viewer", password, "auditor", UUID(t.site))
    t.login("viewer", password)
    t.admin("POST", "/visits", basic, 403)
    t.admin("POST", path, dict(revision=1, action="void", reason="사유"), 403)


def test_booking_conflict_preserves_original_and_redemption(trial):
    t = trial
    now = epoch()
    basic = dict(site_id=t.site, user_id=t.person, service="상담", starts=now - 10, ends=now + 300)
    id = t.admin("POST", "/reservations", basic, 201)["id"]
    t.admin("POST", "/reservations", {**basic, "starts": now + 900, "ends": now + 1200}, 201)
    path = f"/reservations/{id}/time"
    move = dict(
        site_id=t.site,
        before_start=basic["starts"],
        before_end=basic["ends"],
        starts=now + 901,
        ends=now + 1100,
        reason="요청",
    )
    t.admin("PUT", path, move, 409)

    def booking():
        return t.admin("GET", "/reservations?booking_id=" + id)["items"][0]

    assert booking()["starts"] == basic["starts"]
    move.update(starts=now + 301, ends=now + 600)
    t.admin(
        "POST",
        "/visits",
        dict(site_id=t.site, user_id=t.person, confirmed=True, reservation_id=id),
        201,
    )
    t.admin("PUT", path, move, 409)
    [visit] = t.admin("GET", "/visits")["items"]
    corrections = f"/visits/{visit['id']}/changes"
    t.admin("POST", corrections, dict(revision=0, action="void", reason="오류"), 204)
    assert booking()["used_at"] is None
    t.admin("PUT", path, move, 204)
    assert booking()["starts"] == move["starts"] and booking()["moved"]
    [history] = t.admin("GET", f"/reservations/{id}/moves?site_id={t.site}")["items"]
    assert history["reason"] == "요청" and history["handler"] == "owner"
    t.admin("PUT", path, move, 409)
    t.admin("POST", corrections, dict(revision=1, action="restore", reason="복구"), 409)


def test_missed_help_can_be_accepted_without_clearing_the_next_call(trial, monkeypatch):
    t = trial
    d = t.pair(t.site, "android", "attendance")[0]
    d.post("help", {"language": "ko"})
    [first] = t.admin("GET", "/help-calls?state=waiting")["items"]
    later = first["requested_at"] + HELP_LIFETIME + 2
    with monkeypatch.context() as m:
        for module in [device, call_history]:
            m.setattr(module, "epoch", lambda: later)
        assert t.admin("GET", "/help-calls?state=late")["total"] == 1
        # A new request on this device must stay live when the old one is closed.
        m.setattr(device, "epoch", epoch)
        m.setattr(device.Terminal, "help_status", lambda self: "idle")
        d.post("help", {"language": "ja"})
        path = f"/help-calls/{d.id}"
        t.admin("POST", path, dict(id=first["id"], action="accept"), 204)
        assert t.admin("GET", "/menu-counts")["devices"] == 2
        t.admin("POST", path, dict(id=first["id"], action="complete"), 204)
        assert t.admin("GET", "/menu-counts")["devices"] == 1
        [finished] = t.admin("GET", "/help-calls?state=done")["items"]
        assert finished["accepted_at"] - first["requested_at"] == HELP_LIFETIME + 2
        assert finished["handler"] == "owner"
    [new] = t.admin("GET", "/help-calls?state=waiting")["items"]
    assert new["id"] != first["id"] and new["language"] == "ja"
    accept = dict(id=new["id"], action="accept")
    t.admin("POST", path, accept, 204)
    password = secrets.token_urlsafe(24)
    create_admin(t.slug, "next", password, "manager", UUID(t.site))
    t.login("next", password)
    t.admin("POST", path, accept, 409)
    t.admin("POST", path, {**accept, "action": "complete"}, 409)
    t.admin("POST", f"/devices/{d.id}/help", accept, 409)
