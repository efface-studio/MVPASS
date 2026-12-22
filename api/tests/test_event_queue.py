from concurrent.futures import ThreadPoolExecutor

from tests.test_applications import action, apply, portal
from tests.test_forms import enrollment, event


def open_queue(t, limit=2, group=False):
    e = event(t, 1)
    ref = e.pop("id")
    e.update(wait_limit=limit, group_checkin=group)
    update = t.admin("PUT", "/events/" + ref, e)
    return {**e, **update, "id": ref}


def test_explicit_wait_and_atomic_cancel_promotion(trial):
    t = trial
    key = portal(t)
    e = open_queue(t)

    def draft():
        return {"key": key, **enrollment(t, e)}

    first = apply(t, "submit", draft(), 201)
    apply(t, "submit", draft(), 409)

    def try_wait(_):
        body = {**draft(), "wait": True}
        return body, t.http.post("/v1/apply/submit", json=body)

    with ThreadPoolExecutor(max_workers=3) as pool:
        attempts = list(pool.map(try_wait, range(3)))
    assert sorted(r.status_code for _, r in attempts) == [201, 201, 409]
    queued = {
        r.json()["position"]: ({"key": key, "nonce": body["nonce"]}, r.json())
        for body, r in attempts
        if r.status_code == 201
    }
    assert set(queued) == {1, 2}
    assert t.admin("GET", "/applications?state=waiting")["total"] == 2
    assert t.admin("GET", "/applications?state=pending")["total"] == 0
    assert t.admin("GET", "/application-counts")[0]["pending"] == 0
    action(t, queued[1][1]["id"], "attend", 409)
    action(t, first["id"], "cancel")
    assert apply(t, "receipt", queued[1][0])["state"] == "approved"
    assert apply(t, "receipt", queued[2][0])["position"] == 1
    apply(t, "cancel", queued[2][0])
    current = apply(t, "catalog", {"key": key})["events"][0]
    assert current["registered"] == 1 and current["waiting"] == 0


def test_capacity_change_promotes_in_order_without_new_waiters(trial):
    t = trial
    key = portal(t)
    e = open_queue(t)
    first = apply(t, "submit", {"key": key, **enrollment(t, e)}, 201)
    second = apply(t, "submit", {"key": key, **enrollment(t, e), "wait": True}, 201)
    assert first["state"] == "approved" and second["state"] == "waiting"
    before = t.admin("GET", "/events?site_id=" + t.site)[0]
    assert before["attended"] == 0 and before["registered"] == 1 and before["waiting"] == 1
    ref = e.pop("id")
    t.admin("PUT", "/events/" + ref, {**e, "units": 2, "wait_limit": 0})
    after = t.admin("GET", "/events?site_id=" + t.site)[0]
    assert after["waiting"] == 0 and after["registered"] == 2
    action(t, second["id"], "attend")
    assert t.admin("GET", "/events?site_id=" + t.site)[0]["attended"] == 1
