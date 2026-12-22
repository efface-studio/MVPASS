"""Only synthetic data in the isolated test instance may be backdated."""

import os
from uuid import UUID

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict

from facepass.db import bind
from facepass.retention import expire_local
from facepass.security import epoch
from tests.test_local_attendance import PING, member, paired, service_member


@pytest.fixture
def local(trial, monkeypatch):
    monkeypatch.setattr("facepass.retention.Settings.load", lambda: trial.cfg)
    return trial, paired(trial)


def yesterday():
    now = epoch()
    return {**member(), "agreed": now - 172800, "entries": [{"at": now - 86400, "method": "face"}]}


def backdate(t, device, who, *, damage=False):
    dsn = os.environ["FP_ADMIN_URL"]
    assert conninfo_to_dict(dsn)["dbname"].endswith("_test")
    assert t.slug.startswith("qa-")
    past = epoch() - 3600
    with psycopg.connect(dsn) as db:
        bind(db, UUID(t.org))
        person, owned = db.execute(
            """UPDATE fp.local_members SET expires_at=%s WHERE org_id=%s AND site_id=%s
            AND device_id=%s AND local_id=%s RETURNING user_id,created_here""",
            (past, t.org, t.site, device.id, who["id"]),
        ).fetchone()
        if owned:
            db.execute(
                """UPDATE fp.access_permissions SET ends=%s WHERE org_id=%s
                   AND site_id=%s AND user_id=%s""",
                (past, t.org, t.site, person),
            )
        if damage:
            assert (
                db.execute(
                    """UPDATE fp.visits SET seal=%s WHERE org_id=%s AND site_id=%s
                   AND device_id=%s AND user_id=%s""",
                    (os.urandom(32), t.org, t.site, device.id, person),
                ).rowcount
                == 1
            )
        return str(person)


def test_expiry_preview_scope_audit_and_idempotence(local):
    t, device = local
    who = yesterday()
    assert device.post("local-sync", {**PING, "member": who})["results"] == ["attended"]
    survivor = {**yesterday(), "name": "유효한 사용자"}
    device.post("local-sync", {**PING, "member": survivor})
    backdate(t, device, who)
    expected = dict(bindings=1, visits=1, permissions=1, profiles=1)
    before = device.post("local-sync", PING)["revision"]
    assert expire_local(t.slug) == expected
    assert t.admin("GET", "/people?q=연동 검증")["total"] == 1
    assert t.admin("GET", "/visits")["total"] == 2
    assert device.post("local-sync", PING)["revision"] == before
    assert expire_local(t.slug, apply=True) == expected
    assert t.admin("GET", "/people?q=연동 검증")["total"] == 0
    assert t.admin("GET", "/visits")["total"] == 1
    assert device.post("local-sync", PING)["revision"] == before + 1
    assert device.post("local-sync", {**PING, "check": [survivor["id"]]})["members"][0]["active"]
    assert not any(expire_local(t.slug, apply=True).values())
    assert t.admin("GET", "/audit")[0]["action"] == "local.expired"


def test_preserve_other_workplaces_and_administrator_entries(local):
    t, device = local
    who = yesterday()
    device.post("local-sync", {**PING, "member": who})
    person = t.admin("GET", "/people?q=연동 검증")["items"][0]["id"]
    second = t.admin("POST", "/sites", {"name": "독립 사업장"}, 201)["id"]
    t.admin("PUT", f"/people/{person}/sites/{second}", t.permission, 204)
    t.admin("POST", "/visits", dict(site_id=t.site, user_id=person, confirmed=True), 201)
    backdate(t, device, who)
    expected = dict(bindings=1, visits=1, permissions=1, profiles=0)
    assert expire_local(t.slug) == expire_local(t.slug, apply=True) == expected
    assert t.admin("GET", "/people?q=연동 검증&site_id=" + second)["total"] == 1
    assert t.admin("GET", "/people?q=연동 검증&site_id=" + t.site)["total"] == 0
    assert [v["method"] for v in t.admin("GET", "/visits")["items"]] == ["operator"]


def test_existing_member_keeps_separate_authorization(local):
    t, device = local
    user, _ = service_member(t)
    code = t.admin("POST", f"/people/{user}/sites/{t.site}/local-ticket", {"device_id": device.id})
    who = {**yesterday(), "link_code": code["ticket"], "entries": []}
    assert device.post("local-sync", {**PING, "member": who})["action"] == "stored"
    backdate(t, device, who)
    assert expire_local(t.slug, apply=True) == dict(bindings=1, visits=0, permissions=0, profiles=0)
    row = t.admin("GET", "/people?q=TEST-LINK")["items"][0]
    assert row["id"] == user and not row["permissions"][0]["local_enrolled"]


def test_expiry_checks_integrity_and_rolls_back(local):
    t, device = local
    for n in range(2):
        who = {**yesterday(), "name": f"테스트{n}"}
        device.post("local-sync", {**PING, "member": who})
        backdate(t, device, who, damage=n == 1)
    for apply in (False, True):
        with pytest.raises(RuntimeError, match="무결성"):
            expire_local(t.slug, apply=apply)
    assert t.admin("GET", "/people?q=테스트")["total"] == 2
    with pytest.raises(ValueError):
        expire_local(t.slug, limit=501)
    with pytest.raises(ValueError):
        expire_local("unknown-" + t.slug, apply=True)
