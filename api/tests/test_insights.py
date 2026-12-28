"""Real, isolated transactions exercise the charts' permission and calendar boundaries."""

import os
import secrets
from datetime import datetime
from uuid import UUID

import psycopg
import pytest

from facepass import insights
from facepass.db import bind
from facepass.manage import create_admin
from tests.support import ADMIN, Trial
from tests.test_applications import application, submit
from tests.test_inquiries import PUBLIC, message
from tests.test_operator_workspace import enter, path
from tests.test_platform_console import BASE, staff


def test_scoped_daily_counts_keep_empty_days_and_never_return_identities(trial):
    t = trial
    base = "/dashboard/trends"
    second = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    t.admin("POST", "/visits", {"site_id": t.site, "user_id": t.person, "confirmed": True}, 201)
    submit(t, application(t))
    r = t.admin("GET", base + "?days=7")
    assert r["daily"] == [{}] * 6 + [{"attendance": 1, "visitor": 1}]
    assert r["groups"]["methods"] == {"operator": 1}
    assert sum(r["groups"]["applications"].values()) == 1
    assert t.person not in str(r) and t.site not in str(r)
    assert t.admin("GET", base + f"?days=30&site_id={second}")["daily"] == [{}] * 30
    for invalid in ("0", "31", "xyz"):
        t.admin("GET", base + "?days=" + invalid, status=422)
    password = secrets.token_urlsafe(22)
    create_admin(t.slug, "site-scope", password, "auditor", UUID(second))
    t.login("site-scope", password)
    assert t.admin("GET", base)["groups"] == {}
    t.admin("GET", base + "?site_id=" + t.site, status=403)
    other = Trial(t.http, t.cfg, t.authority)
    assert other.admin("GET", base)["groups"] == {}


def test_equal_korean_time_windows_across_year_end(trial, monkeypatch):
    t = trial

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2027, 1, 1, 1, 20, tzinfo=tz)

    monkeypatch.setattr(insights, "datetime", Clock)
    p = insights.Period(7).params
    times = [
        p["base"] - 1,
        p["base"],
        p["prior_end"] - 1,
        p["prior_end"],
        p["start"] - 1,
        p["start"],
        p["end"] - 1,
        p["end"],
    ]
    for moment in times:
        ref = submit(t, application(t))
        with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
            bind(db, UUID(t.org))
            db.execute(
                "UPDATE fp.applications SET submitted_at=%s WHERE org_id=%s AND id=%s",
                (moment, t.org, ref),
            )
    r = t.admin("GET", "/dashboard/trends?days=7")
    assert r["start"] == "2026-12-26"
    assert r["as_of"] == p["end"] - 1
    assert r["previous"] == {"visitor": 2}
    assert r["daily"] == [{"visitor": 1}] + [{}] * 5 + [{"visitor": 1}]


@pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 DB 필요")
def test_separate_platform_and_workspace_stats(trial):
    t = trial
    url = BASE + "/overview/trends"
    assert t.http.get(url).status_code == 401
    op = staff(t)
    base = t.http.get(url, headers=op).json()
    lead = message()
    assert t.http.post(PUBLIC, json=lead).status_code == 201
    r = t.http.get(url, headers=op).json()
    assert r["daily"][-1]["inquiries"] == base["daily"][-1].get("inquiries", 0) + 1
    assert r["groups"]["inquiries"]["new"] > 0
    assert "organizations" in r["daily"][-1]
    assert all(lead[k] not in str(r) for k in ("name", "organization", "email", "phone"))
    h = enter(t, op)
    shared = t.http.get(path(t.org) + "/dashboard/trends", headers=h)
    assert shared.status_code == 200 and shared.json()["groups"] == {}
    assert t.http.get(ADMIN + "/overview/trends").status_code == 404
    assert t.http.get(url + "?days=1000", headers=op).status_code == 422
