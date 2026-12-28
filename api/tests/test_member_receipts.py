import os
from datetime import datetime

import psycopg

from facepass.security import epoch
from facepass.visits import KST
from tests.support import Trial
from tests.test_web_members import Browser, options


def test_signup_receipt_replaces_personal_lookups(trial):
    t = trial
    b = Browser(t)
    options(t)
    registration = {**b.profile, "track_status": True}
    result = b.send("POST", "signup", registration, 201)
    code = {"code": result["receipt"]}
    assert 0 < result["expires_at"] - epoch() <= 30 * 86400

    def lookup():
        return b.send("POST", "signup-status", code)

    b.send("POST", "signup-status", {"login": registration["login"]}, 422)
    b.send("POST", "signup-status", {"code": "A" * 16}, 404)
    pending = lookup()
    assert pending["state"] == "pending" and "login" not in pending
    assert registration["name"] not in str(pending)
    accounts = t.admin("GET", "/members/" + t.site)["items"]
    assert code["code"] not in str(accounts)
    (item,) = accounts
    assert item["receipt_expires"] == result["expires_at"]
    path = f"/members/{t.site}/{item['id']}"
    t.admin("PUT", path + "/follow-up", {"reason": "free-form"}, 422)
    t.admin("PUT", path + "/follow-up", {"reason": "identity"}, 204)
    assert lookup()["follow_up"] == "identity" and lookup()["state"] == "follow_up"
    t.admin("PUT", path + "/follow-up", {"reason": None}, 204)
    assert lookup()["state"] == "pending"
    t.admin("DELETE", path + "?pending=true", status=204)
    assert lookup() == {"state": "closed"}
    b.approve(b.signup())
    assert lookup() == {"state": "closed"}
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        assert db.execute(
            "SELECT account_id IS NULL FROM fp.signup_receipts WHERE org_id=%s", (t.org,)
        ).fetchone()[0]
        db.execute("UPDATE fp.signup_receipts SET expires_at=0 WHERE org_id=%s", (t.org,))
    b.send("POST", "signup-status", code, 404)


def test_recovery_contact_and_status_are_tenant_specific(trial):
    t = trial
    path = "/members/" + t.site
    helpdesk = {"help_phone": "02-0000-0000", "help_desk": "2층 안내 창구"}
    t.admin("PUT", path, {"signup_open": True, "member_intake": True, **helpdesk})
    b = Browser(t)
    data = b.send("POST", "signup", {**b.profile, "track_status": True}, 201)
    (contact,) = b.send("GET", "service-desk")
    assert contact["help_phone"] == helpdesk["help_phone"]
    ref = t.admin("GET", path)["items"][0]["id"]
    b.approve(ref)
    assert b.send("POST", "signup-status", {"code": data["receipt"]}) == {"state": "approved"}
    options(t, opened=False)
    assert b.send("GET", "service-desk")[0]["help_desk"] == helpdesk["help_desk"]
    t.admin(
        "PUT",
        path,
        {"signup_open": False, "member_intake": True, "help_phone": "javascript:bad"},
        422,
    )
    other = Trial(t.http, t.cfg, t.authority)
    stranger = Browser(other)
    assert helpdesk["help_phone"] not in str(stranger.send("GET", "service-desk"))
    stranger.send("POST", "signup-status", {"code": data["receipt"]}, 404)


def test_my_visits_only_show_my_branch_and_verified_rows(trial):
    t = trial
    web = Browser(t).active()
    data = dict(user_id=web.person, site_id=t.site, confirmed=True)
    record = t.admin("POST", "/visits", data, 201)
    t.admin("POST", "/visits", data, 409)
    t.admin("POST", "/visits", {**data, "user_id": t.person}, 201)
    day = datetime.fromtimestamp(record["moment"], KST).date().isoformat()
    (row,) = web.send("GET", "visits?day=" + day)["items"]
    assert row["moment"] == record["moment"] and row["purpose"] == "attendance"
    assert not {"user_id", "device_id", "admin_id", "seal", "method"}.intersection(row)
    assert not web.send("GET", "visits?day=2001-01-01")["total"]
    other = Browser(t, "someone").active()
    assert not other.send("GET", "visits?user_id=" + web.person)["items"]
    web.login()
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.visits SET seal=%s WHERE org_id=%s AND user_id=%s",
            (os.urandom(32), t.org, web.person),
        )
    web.send("GET", "visits", expect=409)


def test_mobile_history_follows_offline_visit_time_and_redemption(trial):
    from uuid import UUID, uuid4

    from psycopg.rows import dict_row

    from facepass.db import Scope, bind
    from facepass.features import contract_for
    from facepass.visits import record_visit

    t = trial
    web = Browser(t).active()
    device, _ = t.pair(t.site, "android", "attendance")
    org, site, user = map(UUID, (t.org, t.site, web.person))
    moment = epoch() - 86400
    attempt = uuid4()
    with psycopg.connect(os.environ["FP_DATABASE_URL"], row_factory=dict_row) as conn:
        conn.execute("SET LOCAL search_path TO fp,pg_catalog")
        bind(conn, org, site)
        ctx = Scope(conn, t.cfg, org, UUID(device.id), site, contract=contract_for(conn, org))
        assert (
            record_visit(ctx, site, user, "attendance", moment, event=attempt, offline=True)
            == "attended"
        )
        assert (
            record_visit(ctx, site, user, "attendance", moment, event=attempt, offline=True)
            == "already_attended"
        )
    now = epoch()
    basic = dict(site_id=t.site, user_id=web.person)
    reserved = t.admin(
        "POST", "/reservations", dict(**basic, service="상담", starts=now, ends=now + 600), 201
    )
    t.admin("POST", "/visits", dict(**basic, reservation_id=reserved["id"], confirmed=True), 201)
    service, attendance = web.send("GET", "visits")["items"]
    assert service["service"] == "상담" and service["purpose"] == "reservation"
    assert attendance["moment"] == moment and attendance["mode"] == "offline"
