from io import BytesIO
from uuid import UUID, uuid4
from zipfile import ZipFile

import pytest

from facepass.manage import local_attendance, verify_logs
from facepass.security import b64, epoch
from tests.support import SYNC, Terminal

PING = {"health": "ok", "app_version": "0.4.0"}


def paired(t, site=None):
    cfg = t.admin(
        "POST",
        "/devices",
        {
            "name": "연동 단말",
            "site_id": site or t.site,
            "platform": "ios",
            "purpose": "attendance",
        },
        201,
    )
    local_attendance(t.slug, UUID(cfg["device_id"]))
    d = Terminal(t.http, t.cfg, t.org, cfg["device_id"], "ios")
    result = d.post("pair", {"code": cfg["code"], "public_key": b64(d.point), "platform": "ios"})
    assert result["local_sync"] and result["purpose"] == "attendance"
    return d


def member():
    now = epoch()
    return dict(
        id=str(uuid4()),
        name="연동 검증",
        affiliation="가상 조직",
        registered=now - 86400 * 4,
        agreed=now,
        expires=now + 86400,
        consent_version=1,
        entries=[{"at": now - 86400, "method": "operator"}, {"at": now, "method": "face"}],
    )


def test_signed_local_attendance_is_separate(trial, monkeypatch):
    t = trial
    d = paired(t)
    d.post("sync", SYNC, status=403)
    t.device.post("local-sync", PING, status=403)
    with pytest.raises(ValueError):
        local_attendance(t.slug, UUID(t.device.id))
    assert d.post("local-sync", PING)["action"] == "connected"
    user = member()
    body = {**PING, "member": user}
    path, headers, raw = d.request("local-sync", body)
    first = t.http.post(path, headers=headers, content=raw)
    assert d.unpack(first, "local-sync", headers["x-nonce"])["results"] == ["attended", "attended"]
    assert t.http.post(path, headers=headers, content=raw).status_code == 409
    assert d.post("local-sync", body)["results"] == ["already_attended", "already_attended"]
    people = t.admin("GET", "/people?q=연동 검증")
    row = people["items"][0]
    assert people["total"] == 1 and row["affiliation"] == user["affiliation"]
    perm = row["permissions"][0]
    assert perm["service_only"] and perm["local_enrolled"] and not perm["enrolled"]
    assert t.admin("GET", "/dashboard")["attendance"] == 1
    assert t.admin("GET", "/logs")["total"] == 0
    logs = t.admin("GET", "/visits")
    assert logs["total"] == 2 and [x["method"] for x in logs["items"]] == [
        "local_face",
        "local_operator",
    ]
    monkeypatch.setattr("facepass.manage.Settings.load", lambda: t.cfg)
    verify_logs(t.slug)
    assert d.post("local-sync", {**PING, "member": member()})["action"] == "conflict"
    assert d.post("local-sync", {**PING, "check": [user["id"]]})["members"][0]["active"]
    t.admin("DELETE", "/people/" + row["id"], status=204)
    assert d.post("local-sync", body)["action"] == "disabled"
    assert not d.post("local-sync", {**PING, "check": [user["id"]]})["members"][0]["active"]
    assert t.admin("GET", "/people?q=연동 검증")["total"] == 0


def test_no_photos_late_consent_or_wrong_members(trial):
    t = trial
    d = paired(t)
    who = member()
    for variant in [
        dict(expires=epoch() + 7 * 365 * 86400),
        dict(agreed=epoch() + 180),
        dict(entries=[{"at": epoch() + 240, "method": "face"}]),
        dict(entries=[{"at": epoch(), "method": "access"}]),
        dict(photo="raw"),
        dict(vectors=[]),
    ]:
        d.post("local-sync", {**PING, "member": {**who, **variant}}, status=422)
    assert d.post("local-sync", {**PING, "member": who})["action"] == "stored"
    other = paired(t, t.admin("POST", "/sites", {"name": "다른 사업장"}, 201)["id"])
    assert not other.post("local-sync", {**PING, "check": [who["id"]]})["members"]
    other.post("local-sync", {**PING, "retire": who["id"]})
    assert d.post("local-sync", {**PING, "check": [who["id"]]})["members"][0]["active"]
    assert d.post("local-sync", {**PING, "retire": who["id"]})["action"] == "retired"
    assert d.post("local-sync", {**PING, "member": who})["action"] == "disabled"
    assert t.admin("GET", "/people?q=연동 검증")["total"] == 0
    t.admin("POST", "/devices/" + d.id + "/command", {"command": "block"})
    assert d.post("local-sync", PING)["action"] == "blocked"
    assert d.post("local-sync", {**PING, "member": member()})["action"] == "blocked"


def test_remote_state_attendance_and_erasure(trial):
    t = trial
    d = paired(t)
    source = member()
    first = {**PING, "member": {**source, "entries": []}}
    assert d.post("local-sync", first)["action"] == "stored"
    person = t.admin("GET", "/people?q=연동 검증")["items"][0]
    key = "/people/" + person["id"]
    data = {
        "name": "다른 이름",
        "affiliation": "개발",
        "employee_no": person["employee_no"],
        "enabled": True,
    }
    query = {**PING, "check": [source["id"]]}
    assert d.post("local-sync", query)["offline_seconds"] == 0
    t.admin("PUT", "/sites/" + t.site, {"name": "서버 사업장", "offline_seconds": 900})
    rev = d.post("local-sync", PING)["revision"]
    assert rev == d.post("local-sync", PING)["revision"]
    t.admin("PUT", key, data)
    assert d.post("local-sync", PING)["revision"] > rev
    receipt = d.post("local-sync", query)
    assert receipt["offline_seconds"] == 900
    profile = receipt["members"][0]
    assert (profile["name"], profile["affiliation"]) == ("다른 이름", "개발")
    assert profile["until"] == source["expires"] and not profile["retired"]
    t.admin("PUT", key, {**data, "enabled": False})
    assert d.post("local-sync", query)["members"] == [
        {"id": source["id"], "active": False, "retired": False}
    ]
    assert d.post("local-sync", {**PING, "member": source})["action"] == "disabled"
    t.admin("PUT", key, data)
    rev = d.post("local-sync", PING)["revision"]
    visit = t.admin(
        "POST", "/visits", {"site_id": t.site, "user_id": person["id"], "confirmed": True}, 201
    )
    assert d.post("local-sync", PING)["revision"] > rev
    assert d.post("local-sync", query)["members"][0]["attended"] == visit["moment"]
    assert d.post("local-sync", {**PING, "member": source})["results"] == [
        "attended",
        "already_attended",
    ]
    assert t.admin("GET", "/visits?device_id=" + d.id)["total"] == 1
    assert t.admin("GET", "/visits?device_id=" + t.device.id)["total"] == 0
    assert t.admin("GET", "/visits")["total"] == 2
    download = t.http.get("/v1/admin/visits.xlsx?device_id=" + d.id)
    assert download.status_code == 200
    with ZipFile(BytesIO(download.content)) as book:
        names = book.read("xl/sharedStrings.xml").decode()
        assert all(
            term in names
            for term in ("단말 직접 확인", "연동 단말", "다른 이름", "개발", "단말 동기화")
        )
        assert "담당자 확인" not in names
        assert book.read("xl/worksheets/sheet1.xml").count(b"<row ") == 2
    t.admin("DELETE", key + "/sites/" + t.site + "/face", status=204)
    assert d.post("local-sync", query)["members"] == [
        {"id": source["id"], "active": False, "retired": True}
    ]
    assert not t.admin("GET", "/people?q=다른 이름")["items"][0]["permissions"][0]["local_enrolled"]
    assert d.post("local-sync", first)["action"] == "disabled"


def test_retirement_keeps_independent_membership(trial):
    t = trial
    d = paired(t)
    source = member()
    d.post("local-sync", {**PING, "member": source})
    person = t.admin("GET", "/people?q=연동 검증")["items"][0]
    another = t.admin("POST", "/sites", {"name": "유지할 곳"}, 201)["id"]
    t.admin("PUT", "/people/" + person["id"] + "/sites/" + another, t.permission, 204)
    assert d.post("local-sync", {**PING, "retire": source["id"]})["action"] == "retired"
    assert t.admin("GET", "/people?q=연동 검증&site_id=" + t.site)["total"] == 0
    assert t.admin("GET", "/people?q=연동 검증&site_id=" + another)["total"] == 1
    assert t.admin("POST", "/devices/" + d.id + "/command", {"command": "wipe"})["state"] == "wipe"
    assert d.post("local-sync", PING)["action"] == "wipe"
    assert d.post("wipe", {})["action"] == "wiped"
    d.post("local-sync", PING, status=401)


def service_member(t, name="연동 검증", affiliation="가상 조직"):
    now = epoch()
    body = dict(
        employee_no="TEST-LINK",
        name=name,
        affiliation=affiliation,
        site_id=t.site,
        permission=dict(service_only=True, starts=now - 60, ends=now + 3600, enabled=True),
    )
    return t.admin("POST", "/people", body, 201)["id"], body["permission"]


def test_link_existing_by_scoped_single_use_ticket(trial):
    t = trial
    device = paired(t)
    other = paired(t)
    user, permission = service_member(t)
    path = f"/people/{user}/sites/{t.site}/local-ticket"
    data = {"device_id": device.id}
    t.admin("POST", path, {"device_id": t.device.id}, 409)
    who = member()
    report = {**PING, "member": who}
    assert device.post("local-sync", report)["action"] == "conflict"
    first = t.admin("POST", path, data)
    code = t.admin("POST", path, data)
    assert len(code["ticket"]) == 10 and code["valid_seconds"] == 300
    payload = {**who, "link_code": code["ticket"]}
    for receiver, bad in [
        (other, payload),
        (device, {**payload, "link_code": first["ticket"]}),
        (device, {**payload, "name": "다른 사람"}),
        (device, {**payload, "affiliation": "다른 소속"}),
    ]:
        assert receiver.post("local-sync", {**PING, "member": bad})["action"] == "conflict"
    assert t.admin("GET", "/visits")["total"] == 0
    receipt = device.post("local-sync", {**PING, "member": payload})
    assert receipt["results"] == ["out_of_period", "attended"]
    assert receipt["until"] == permission["ends"]
    assert device.post("local-sync", report)["results"] == ["out_of_period", "already_attended"]
    t.admin("POST", path, data, 409)
    assert t.admin("GET", "/visits?user_id=" + user)["total"] == 1
    assert t.admin("GET", "/people?q=TEST-LINK")["items"][0]["permissions"][0]["local_enrolled"]
    assert device.post("local-sync", {**PING, "retire": who["id"]})["action"] == "retired"
    assert not t.admin("GET", "/people?q=TEST-LINK")["items"][0]["permissions"][0]["local_enrolled"]
    assert device.post("local-sync", {**PING, "member": payload})["action"] == "disabled"
    retry = {**payload, "id": str(uuid4()), "entries": []}
    assert device.post("local-sync", {**PING, "member": retry})["action"] == "conflict"
    retry["link_code"] = t.admin("POST", path, data)["ticket"]
    assert device.post("local-sync", {**PING, "member": retry})["action"] == "stored"
    device.post("local-sync", {**PING, "retire": who["id"]})
    assert device.post("local-sync", {**PING, "check": [retry["id"]]})["members"][0]["active"]


def test_ticket_budget_disabled_membership_and_invalid_input(trial):
    t = trial
    d = paired(t)
    user, permission = service_member(t)
    path = f"/people/{user}/sites/{t.site}"

    def ticket():
        return t.admin("POST", path + "/local-ticket", {"device_id": d.id})["ticket"]

    who = member()
    one = ticket()
    d.post("local-sync", {**PING, "member": {**who, "link_code": "fff"}}, status=422)
    for _ in range(5):
        assert (
            d.post(
                "local-sync", {**PING, "member": {**who, "name": "다른 이름", "link_code": one}}
            )["action"]
            == "conflict"
        )
    assert (
        d.post("local-sync", {**PING, "member": {**who, "link_code": one}})["action"] == "conflict"
    )
    two = ticket()
    t.admin("PUT", path, {**permission, "enabled": False}, 204)
    assert (
        d.post("local-sync", {**PING, "member": {**who, "link_code": two}})["action"] == "conflict"
    )
    t.admin("PUT", path, permission, 204)
    assert (
        d.post("local-sync", {**PING, "member": {**who, "link_code": two}})["action"] == "conflict"
    )
    assert (
        d.post("local-sync", {**PING, "member": {**who, "link_code": ticket()}})["action"]
        == "stored"
    )


def test_online_confirmation_requires_signed_fresh_scoped_authorization(trial, monkeypatch):
    t = trial
    d = paired(t)
    other = paired(t)
    who = {**member(), "entries": []}
    assert d.post("local-sync", {**PING, "member": who})["action"] == "stored"
    proposal = {"at": epoch(), "method": "face"}
    check = {**PING, "check": [who["id"]], "propose": proposal}
    d.post("local-sync", {**check, "check": []}, status=422)
    assert "confirmation" not in d.post(
        "local-sync", {**check, "propose": {**proposal, "at": epoch() - 60}}
    )
    approved = d.post("local-sync", check)["confirmation"]
    assert t.admin("GET", "/visits")["total"] == 0
    send = {**PING, "confirm": approved}
    for field in [
        dict(method="operator"),
        dict(at=approved["at"] + 1),
        dict(id=str(uuid4())),
        dict(token="0" * 64),
    ]:
        d.post("local-sync", {**PING, "confirm": {**approved, **field}}, status=403)
    other.post("local-sync", send, status=403)
    with monkeypatch.context() as patch:
        patch.setattr("facepass.local_attendance.epoch", lambda: approved["checked_at"] + 31)
        d.post("local-sync", send, status=403)
    assert t.admin("GET", "/visits")["total"] == 0
    result = d.post("local-sync", send)
    assert result["results"] == ["attended"] and result["revision"] > 0
    assert d.post("local-sync", send)["results"] == ["already_attended"]
    assert "confirmation" not in d.post("local-sync", check)
    assert d.post("local-sync", {**PING, "member": {**who, "entries": [proposal]}})["results"] == [
        "already_attended"
    ]
    logs = t.admin("GET", "/visits")
    assert logs["total"] == 1 and logs["items"][0]["mode"] == "online"
    assert logs["items"][0]["method"] == "local_face"


def test_online_confirmation_checks_revocation_again(trial):
    t = trial
    d = paired(t)
    who = {**member(), "entries": []}
    d.post("local-sync", {**PING, "member": who})
    event = d.post(
        "local-sync",
        {**PING, "check": [who["id"]], "propose": {"at": epoch(), "method": "operator"}},
    )
    user = t.admin("GET", "/people?q=연동 검증")["items"][0]
    t.admin(
        "PUT",
        f"/people/{user['id']}/sites/{t.site}",
        dict(starts=epoch() - 60, ends=epoch() + 600, enabled=False),
        204,
    )
    answer = d.post("local-sync", {**PING, "confirm": event["confirmation"]})
    assert answer["action"] == "disabled"
    assert t.admin("GET", "/visits")["total"] == 0


def test_device_health_uses_actual_last_signed_status(trial):
    t = trial
    device = paired(t)
    for health, free in [("camera", 192), ("thermal", 311), ("memory", 0), ("ok", 1200)]:
        reply = device.post("local-sync", {**PING, "health": health, "memory_mb": free})
        assert reply["action"] == "connected"
        status = next(d for d in t.admin("GET", "/devices") if d["id"] == device.id)
        assert status["health"] == health and status["memory_mb"] == free and status["online"]
        assert (
            status["model_version"] == "SFace INT8" and status["app_version"] == PING["app_version"]
        )
    device.post("local-sync", {**PING, "memory_mb": -1}, status=422)
    device.post("local-sync", {**PING, "memory_mb": "1200"}, status=422)


def test_wiped_device_releases_only_its_own_links_and_can_be_replaced(trial):
    t = trial
    old = paired(t)
    replacement = paired(t)
    source = member()
    other = {**member(), "name": "다른 단말 사용자"}
    old.post("local-sync", {**PING, "member": source})
    replacement.post("local-sync", {**PING, "member": other})

    def person():
        return t.admin("GET", "/people?q=연동 검증")["items"][0]

    key = person()["id"]
    t.admin("POST", "/devices/" + old.id + "/command", {"command": "wipe"})
    assert old.post("local-sync", PING)["action"] == "wipe"
    assert person()["permissions"][0]["local_enrolled"]
    assert old.post("wipe", {})["action"] == "wiped"
    assert not person()["permissions"][0]["local_enrolled"]
    keep = replacement.post("local-sync", {**PING, "check": [other["id"]]})
    assert keep["members"][0]["active"]
    assert t.admin("GET", "/visits?user_id=" + key)["total"] == 2
    code = t.admin(
        "POST", f"/people/{key}/sites/{t.site}/local-ticket", {"device_id": replacement.id}
    )
    source.update(id=str(uuid4()), link_code=code["ticket"], entries=[])
    assert replacement.post("local-sync", {**PING, "member": source})["action"] == "stored"
    assert person()["permissions"][0]["local_enrolled"]
    assert person()["id"] == key
