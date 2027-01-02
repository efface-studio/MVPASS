"""Verify the rows that actually leave the console in a selected Excel file."""

import os
import secrets
from uuid import uuid4

import psycopg
import pytest

from facepass.manage import create_admin, create_operator
from tests.test_operator_team import PATH, create_manager
from tests.test_platform_console import BASE, staff
from tests.test_sheets import opened

pytestmark = pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 DB 필요")
ORGS = BASE + "/organizations"


def test_institution_sort_recent_and_selected_export(trial):
    t = trial
    stem = "desk-" + secrets.token_hex(6)
    assert t.http.get(ORGS, params={"excel": True, "picked": t.org}).status_code == 401
    staff(t)
    ids = {}
    for label in ("c", "a", "b"):
        ids[label] = str(
            create_admin(stem + label, "owner", secrets.token_urlsafe(25), name=stem + label)
        )
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.organizations SET created_at=now()-interval '31 days' WHERE id=%s",
            (ids["a"],),
        )
    params = dict(q=stem, sort="name", descending=False)
    rows = t.http.get(ORGS, params=params).json()
    assert [row["name"] for row in rows["items"]] == [stem + x for x in "abc"]
    assert (
        t.http.get(ORGS, params={**params, "offset": 1, "descending": True}).json()["items"][0][
            "name"
        ]
        == stem + "b"
    )
    assert t.http.get(ORGS, params={**params, "recent": True}).json()["total"] == 2
    pick = {**params, "excel": True, "picked": [ids["b"], ids["c"]]}
    labels, n = opened(t.http.get(ORGS, params=pick))
    assert n == 2 and stem + "a" not in labels and stem + "b" in labels
    for change, expected in [
        ({"recent": True, "picked": ids["a"]}, 409),
        ({"picked": t.org}, 409),
        ({"picked": str(uuid4())}, 409),
        ({"picked": [ids["b"]] * 2}, 409),
        ({"sort": "unsupported"}, 422),
        ({"picked": [ids["b"]] * 26}, 422),
        ({"excel": False}, 422),
        ({"picked": "invalid"}, 422),
    ]:
        assert t.http.get(ORGS, params={**pick, **change}).status_code == expected


def test_operator_sort_and_selection_recheck_export_rights(trial):
    t = trial
    stem = "desk-" + secrets.token_hex(6)
    for letter in "ba":
        create_operator(stem + letter, secrets.token_urlsafe(24))
    create_manager(t)
    params = dict(q=stem, sort="login", descending=False)
    rows = t.http.get(PATH, params=params).json()["items"]
    assert [r["login"] for r in rows] == [stem + "a", stem + "b"]
    for key in ["login", "role", "status", "sessions", "last_login", "review_due"]:
        assert (
            t.http.get(PATH, params={**params, "sort": key, "descending": True}).json()["total"]
            == 2
        )
    pick = {**params, "excel": True, "picked": rows[1]["id"]}
    labels, n = opened(t.http.get(PATH, params=pick))
    assert n == 1 and stem + "a" not in labels and stem + "b" in labels
    assert t.http.get(PATH, params={**pick, "q": "not-" + stem}).status_code == 409
    assert t.http.get(PATH, params={**pick, "sort": "unsupported"}).status_code == 422
    staff(t)
    assert t.http.get(PATH, params=pick).status_code == 403
