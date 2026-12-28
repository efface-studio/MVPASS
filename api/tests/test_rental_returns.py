import os
import secrets
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID, uuid4

import pytest

from facepass import rental_returns
from facepass.manage import create_admin
from facepass.security import epoch
from tests.support import ADMIN
from tests.test_applications import action, application, apply, portal, resource, submit
from tests.test_operator_workspace import enter
from tests.test_operator_workspace import path as workspace
from tests.test_platform_console import staff
from tests.test_rental_rules import at, configure, loan, policy
from tests.test_resource_policies import adjust
from tests.test_sheets import opened


def start(t, amount=3):
    asset = resource(t, "item", amount, "반납 확인용 마이크")
    ref = submit(t, application(t, "item", asset, amount))
    action(t, ref, "approve")
    row = action(t, ref, "start")
    return asset, ref, f"/applications/{t.site}/{ref}/returns", row["version"]


def test_partial_parallel_double_submit_and_loan_capacity(trial):
    t = trial
    asset, ref, path, v = start(t)
    batch = {"version": v, "main": {"normal": 2}}
    with ThreadPoolExecutor(max_workers=2) as pool:
        answers = list(
            pool.map(lambda _: t.http.post(ADMIN + path, json=batch).status_code, range(2))
        )
    assert sorted(answers) == [200, 409]
    assert t.admin("GET", "/resources")[0]["in_use"] == 1
    assert t.admin("GET", "/rental-movements")["total"] == 1
    assert (
        t.admin("GET", "/applications?ref=" + ref)["items"][0]["returns"]["main"]["remaining"] == 1
    )
    t.admin("POST", path, {"version": v + 1, "main": {"normal": 2}}, 409)
    submit(t, application(t, "item", asset, 3), 409)
    next_id = submit(t, application(t, "item", asset, 2))
    action(t, next_id, "approve")
    submit(t, application(t, "item", asset, 1), 409)
    final = action(t, ref, "finish")
    assert final["returns"]["main"]["normal"] == 3
    assert final["state"] == "completed"
    assert t.admin("GET", "/rental-movements?ref=" + ref)["items"][0]["normal"] == 1
    submit(t, application(t, "item", asset, 1))
    t.admin("POST", path, {"version": v + 2, "main": {"normal": 1}}, 409)


def test_damage_loss_hold_after_expiry_partial_restoration_and_excel(trial, monkeypatch):
    t = trial
    asset, ref, path, v = start(t, 4)
    settled = t.admin(
        "POST", path, {"version": v, "main": {"normal": 1, "damaged": 2, "missing": 1}}
    )
    assert settled["state"] == "completed"
    assert t.admin("GET", "/applications?unavailable=1")["total"] == 1
    stock = t.admin("GET", "/resources")[0]
    assert [stock[k] for k in ("in_use", "damaged", "missing")] == [0, 2, 1]
    t.admin("PUT", f"/resources/{asset}/status", {"site_id": t.site, "action": "archive"}, 409)
    hour = epoch() + 86400 * 8
    submit(t, application(t, "item", asset, 2, hour, hour + 3600), 409)
    t.admin("POST", path, {"version": v + 1, "restore": True, "main": {"missing": 2}}, 409)
    t.admin("POST", path, {"version": v + 1, "restore": True, "main": {"normal": 1}}, 409)
    restored = t.admin("POST", path, {"version": v + 1, "restore": True, "main": {"damaged": 1}})
    assert restored["returns"]["main"] == {"normal": 2, "damaged": 1, "missing": 1, "remaining": 0}
    t.admin("POST", path, {"version": v + 1, "restore": True, "main": {"damaged": 1}}, 409)
    submit(t, application(t, "item", asset, 3, hour, hour + 3600), 409)
    pending = submit(t, application(t, "item", asset, 2, hour, hour + 3600))
    action(t, pending, "approve")
    t.admin("POST", path, {"version": v + 2, "restore": True, "main": {"damaged": 1, "missing": 1}})
    assert not t.admin("GET", "/applications?unavailable=1")["items"]
    submit(t, application(t, "item", asset, 2, hour, hour + 3600))
    labels, n = opened(
        t.http.get(ADMIN + "/rental-movements?limit=1&excel=true&resource_id=" + asset)
    )
    assert (
        n == 3 and "재고 복구" in labels and "분실 회수" in labels and "01000000000" not in labels
    )
    assert "미반납" in opened(t.http.get(ADMIN + "/applications?kind=item&excel=true"))[0]
    assert t.admin("GET", f"/rental-movements?resource_id={uuid4()}")["total"] == 0


def test_linked_independent_quantities_and_self_service_finishes_only_outstanding(trial):
    t = trial
    main = resource(t, "item", 3, "무선 마이크")
    extra = resource(t, "item", 3, "전원선")
    key = portal(t)
    base = policy(max_quantity=3, self_service=True, conditions={"self_finish": True})
    configure(t, extra, base)
    configure(t, main, {**base, "linked_ids": [extra], "link_per_unit": True})
    draft = loan(t, key, main, extra, quantity=3)
    row = apply(t, "submit", draft, 201)
    if row["state"] == "approved":
        row = action(t, row["id"], "start")
    url = f"/applications/{t.site}/{row['id']}/returns"
    v = row["version"]
    t.admin("POST", url, {"version": v, "main": {"normal": 1}, "linked": {"normal": 4}}, 409)
    assert t.admin("GET", "/rental-movements")["total"] == 0
    result = t.admin(
        "POST", url, {"version": v, "main": {"normal": 3}, "linked": {"normal": 1, "damaged": 1}}
    )
    assert result["state"] == "in_use" and result["returns"]["linked"]["remaining"] == 1
    assert {s["name"]: s["in_use"] for s in t.admin("GET", "/resources")} == {
        "무선 마이크": 0,
        "전원선": 1,
    }
    apply(t, "submit", loan(t, key, extra, quantity=2), 409)
    final = adjust(t, draft, "finish", v + 1)
    assert final["state"] == "completed" and final["returns"]["linked"]["damaged"] == 1
    assert t.admin("GET", "/rental-movements?resource_id=" + main)["total"] == 1
    assert t.admin("GET", "/rental-movements?resource_id=" + extra)["total"] == 2
    apply(t, "submit", loan(t, key, extra, quantity=3), 409)
    apply(t, "submit", loan(t, key, extra, quantity=2), 201)


def test_cleanup_window_is_per_partial_return(trial, monkeypatch):
    t = trial
    now = epoch()
    at(monkeypatch, now)
    monkeypatch.setattr(rental_returns, "epoch", lambda: now)
    asset = resource(t, "item", 2)
    key = portal(t)
    configure(t, asset, policy(max_quantity=2, conditions={"after": 5}))
    row = apply(t, "submit", loan(t, key, asset, quantity=2), 201)
    row = action(t, row["id"], "start")
    path = f"/applications/{t.site}/{row['id']}/returns"
    t.admin("POST", path, {"version": row["version"], "main": {"normal": 1}})
    at(monkeypatch, now + 180)
    action(t, row["id"], "finish")
    at(monkeypatch, now + 299)
    apply(t, "submit", loan(t, key, asset), 409)
    at(monkeypatch, now + 300)
    apply(t, "submit", loan(t, key, asset, quantity=2), 409)
    assert apply(t, "submit", loan(t, key, asset), 201)["state"] == "approved"
    at(monkeypatch, now + 480)
    assert apply(t, "submit", loan(t, key, asset), 201)["state"] == "approved"


def test_access_and_validation(trial):
    t = trial
    asset, ref, path, version = start(t)
    other = t.admin("POST", "/sites", {"name": "타 지점"}, 201)["id"]
    data = {"version": version, "main": {"normal": 1}}
    t.admin("POST", path.replace(t.site, other), data, 404)
    for invalid in ({"missing": True}, {"damaged": -1}, {"normal": "1"}, {"normal": 1, "extra": 3}):
        t.admin("POST", path, {"version": version, "main": invalid}, 422)
    t.admin("POST", path, {"version": version}, 422)
    t.admin("POST", path, {"version": version, "linked": {"normal": 1}}, 422)
    t.admin("POST", path, data)
    assert t.admin("GET", "/rental-movements?site_id=" + other)["total"] == 0
    assert opened(t.http.get(ADMIN + "/rental-movements?excel=true&site_id=" + other))[1] == 0


@pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 전용 격리 DB 필요")
def test_permission_matrix_includes_operator_and_scoped_staff(trial):
    t = trial
    _, _, path, version = start(t)
    other = t.admin("POST", "/sites", {"name": "대여 금지 분관"}, 201)["id"]
    data = {"version": version, "main": {"normal": 1}}
    pw = secrets.token_urlsafe(24)
    create_admin(t.slug, "readonly", pw, "auditor", UUID(t.site))
    create_admin(t.slug, "other-branch", pw, "manager", UUID(other))
    t.login("readonly", pw)
    t.admin("POST", path, data, 403)
    assert t.http.get(ADMIN + "/rental-movements?excel=1").status_code == 403
    t.login("other-branch", pw)
    t.admin("POST", path, data, 403)
    assert t.http.get(ADMIN + "/rental-movements?site_id=" + t.site).status_code == 403
    headers = enter(t, staff(t))
    result = t.http.post(workspace(t.org) + path, headers=headers, json=data)
    assert result.status_code == 200 and result.json()["returns"]["main"]["remaining"] == 2
    assert (
        opened(t.http.get(workspace(t.org) + "/rental-movements?excel=true", headers=headers))[1]
        == 1
    )
    assert t.admin("GET", "/rental-movements")["total"] == 0
