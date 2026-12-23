"""Synthetic center enrollment and isolation through the public routes."""

import os
from datetime import date, timedelta

import psycopg
import pytest
from psycopg.types.json import Jsonb

from facepass import center_expiry, center_members, membership
from facepass.features import MODULES
from facepass.security import epoch
from facepass.service_policy import YOUTH_PRESET
from tests.test_web_members import Browser, options


def db():
    return psycopg.connect(os.environ["FP_ADMIN_URL"])


def enable(t):
    with db() as conn:
        conn.execute(
            """UPDATE fp.organizations SET features=features||%s::text[],operations=%s,
            revision=revision+1 WHERE id=%s AND NOT 'member_profile'=ANY(features)""",
            (list(MODULES), Jsonb(YOUTH_PRESET.model_dump(mode="json")), t.org),
        )
    options(t)


def profile(years=18, *, days=0):
    now = center_members.today(epoch())
    birth = date(now.year - years, now.month, min(now.day, 28)) + timedelta(days=days)
    return dict(
        birth=birth.isoformat(),
        gender="여",
        resident=True,
        area=YOUTH_PRESET.area,
        pending_days=YOUTH_PRESET.pending_days,
        consent="self",
        notice="center-members-v1",
    )


def account(t, login="member-alpha", name="김테스트", *, details=None):
    b = Browser(t, login)
    b.profile.update(name=name, center=details or profile())
    return b


def join(t, *args, **kwargs):
    b = account(t, *args, **kwargs)
    res = b.send("POST", "signup", b.profile, 201)
    assert res["state"] == "active"
    b.number = res["number"]
    b.login()
    return b


def child(t):
    return account(
        t,
        details=dict(
            **profile(9), guardian={"name": "보호자", "relationship": "부", "agreed": True}
        )
        | {"consent": "guardian"},
    )


def test_boundary_without_social_prefill_and_no_implicit_opt_in(trial):
    t = trial
    options(t)
    b = account(t)
    b.send("POST", "signup", b.profile, 422)
    assert "member_profile" not in b.send("GET", "signup")[0]
    enable(t)
    assert b.send("GET", "signup")[0]["member_profile"]
    default = Browser(t)
    b.send("POST", "signup", default.profile, 422)
    for detail in [
        dict(profile(), birth=d) for d in ("2000-02-30", "2999-12-12", "20000101", "123", None)
    ] + [
        profile(10),
        dict(profile(), gender=""),
        dict(profile(), resident=1),
        dict(profile(), consent="guardian"),
    ]:
        b.send("POST", "signup", {**b.profile, "center": detail}, 422)
    b.send("POST", "signup", {**b.profile, "name": "012345678"}, 422)
    assert center_members.age(date(2012, 12, 24), date(2026, 12, 23)) == 13
    assert center_members.age(date(2012, 12, 24), date(2026, 12, 24)) == 14
    b = join(t, details=profile(14))
    data = b.send("GET", "profile")
    assert data["number"] == b.number and len(b.number) == 8 and b.number.isdigit()
    assert (
        b.number.endswith(str(center_members.today(epoch()).year)[-3:])
        and data["consent"] == "self"
    )
    assert "guardian" not in data and data["resident"] is True and data["gender"] == "여"
    assert b.send("GET", "me")["site_id"] == t.site
    assert not t.admin("GET", "/members/" + t.site)["items"]
    with db() as conn:
        encrypted = conn.execute(
            "SELECT detail_box FROM fp.center_profiles WHERE org_id=%s", (t.org,)
        ).fetchone()[0]
        assert data["birth"].encode() not in encrypted


def test_child_guardian_review_no_legacy_bypass(trial):
    t = trial
    enable(t)
    b = child(t)
    denied = {
        **b.profile["center"],
        "guardian": {**b.profile["center"]["guardian"], "agreed": False},
    }
    b.send("POST", "signup", {**b.profile, "center": denied}, 422)
    ref = b.signup()
    path = f"/members/{t.site}/{ref}"
    b.send("POST", "login", b.auth, 403)
    assert b.send("GET", "session") is None
    with db() as conn:
        assert not conn.execute(
            "SELECT 1 FROM fp.center_profiles WHERE org_id=%s", (t.org,)
        ).fetchone()
    t.admin("POST", path + "/approve", {"employee_no": "123", "ends": epoch() + 3600}, status=409)
    reviewed = t.admin("POST", path + "/review")
    assert reviewed["center"]["guardian"]["relationship"] == "부" and "password" not in reviewed
    evidence = {"method": "signed_form", "reference": "동의-2026-01", "verified": True}
    t.admin("POST", path + "/guardian", {**evidence, "verified": False}, status=422)
    result = t.admin("POST", path + "/guardian", evidence)
    t.admin("POST", path + "/guardian", evidence, status=404)
    b.login()
    data = b.send("GET", "profile")
    assert (
        data["verified_at"] and "guardian" == data["consent"] and result["number"] == data["number"]
    )
    assert "evidence" not in data and data["birth"] == b.profile["center"]["birth"]


def test_withdrawal_deletes_session_grants_and_profile(trial):
    t = trial
    enable(t)
    b = join(t)
    assert b.send("POST", "qr")["id"]
    b.send("POST", "withdraw", {**b.auth, "agree": False}, 422)
    b.send("POST", "withdraw", {**b.auth, "agree": True, "password": "not-the-password"}, 403)
    assert "member_profile" in b.send("GET", "me")["modules"]
    b.send("POST", "withdraw", {**b.auth, "agree": True}, 204)
    assert b.send("GET", "session") is None
    b.send("POST", "login", b.auth, 401)
    with db() as conn:
        for table in (
            "center_profiles",
            "web_members",
            "member_sessions",
            "member_codes",
            "terminal_members",
        ):
            assert not conn.execute(
                f"SELECT 1 FROM fp.{table} WHERE org_id=%s", (t.org,)
            ).fetchone()
        assert conn.execute("SELECT 1 FROM fp.center_issued WHERE org_id=%s", (t.org,)).fetchone()
    fresh = join(t)
    assert fresh.number != b.number


def test_expiry_no_stale_approval_and_quiet_site_cleanup(trial):
    t = trial
    enable(t)
    b = child(t)
    ref = b.signup()
    with db() as conn:
        conn.execute(
            "UPDATE fp.web_members SET requested_at=%s WHERE org_id=%s AND id=%s",
            (epoch() - membership.PENDING_SECONDS, t.org, ref),
        )
    t.admin("POST", f"/members/{t.site}/{ref}/review", status=404)
    b.send("POST", "login", b.auth, 401)
    from psycopg.rows import dict_row

    class Control:
        def connection(self):
            return psycopg.connect(os.environ["FP_ADMIN_URL"], row_factory=dict_row)

    assert center_expiry.expire(t.http.app.state.pool, Control()) >= 1
    with db() as conn:
        assert not conn.execute(
            "SELECT 1 FROM fp.web_members WHERE org_id=%s AND id=%s", (t.org, ref)
        ).fetchone()
    assert b.signup() != ref


@pytest.mark.parametrize(("when", "expected"), [("2026-01-01", 14), ("2025-12-31", 13)])
def test_age_uses_complete_birthdays(when, expected):
    assert center_members.age(date(2012, 1, 1), date.fromisoformat(when)) == expected
