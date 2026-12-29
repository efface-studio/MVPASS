"""Check the workbook itself, not just the download status."""

import os
import secrets
from io import BytesIO
from uuid import UUID, uuid4
from xml.etree import ElementTree
from zipfile import ZipFile

import pytest

from facepass import sheets
from facepass.manage import create_admin
from facepass.security import epoch
from tests.support import ADMIN, Trial
from tests.test_applications import application, resource, submit
from tests.test_center_stats import visit
from tests.test_forms import event
from tests.test_inquiries import message
from tests.test_kiosk_accounts import app as app
from tests.test_operator_workspace import enter, path
from tests.test_platform_console import staff
from tests.test_web_members import Browser, options


def opened(response):
    assert response.status_code == 200
    assert "no-store" in response.headers["cache-control"]
    assert "spreadsheetml.sheet" in response.headers["content-type"]
    with ZipFile(BytesIO(response.content)) as z:
        sheet = ElementTree.fromstring(z.read("xl/worksheets/sheet1.xml"))
        assert not sheet.findall(".//{*}f")
        assert not sheet.findall(".//{*}hyperlink")
        assert sheet.find(".//{*}autoFilter") is not None
        labels = [
            item.text
            for item in ElementTree.fromstring(z.read("xl/sharedStrings.xml")).findall(".//{*}t")
        ]
        return labels, len(sheet.findall(".//{*}row")) - 1


def test_people_exports_all_pages_current_filters_only(trial):
    t = trial
    for i in range(24):
        t.create_person(f"00SITE{i:02}")
    uri = ADMIN + "/people?excel=true&limit=1&offset=20&q=00SITE"
    labels, n = opened(t.http.get(uri))
    assert n == 24 and "00SITE00" in labels and "00SITE23" in labels and "TEST01" not in labels
    assert opened(t.http.get(uri + "MISS"))[1] == 0
    other = t.admin("POST", "/sites", {"name": "비공개 분관"}, 201)["id"]
    t.admin("PUT", f"/people/{t.person}/sites/{other}", t.permission, 204)
    labels, n = opened(t.http.get(ADMIN + "/people?excel=1&site_id=" + t.site))
    assert "비공개 분관" not in str(labels)
    pw = secrets.token_urlsafe(20)
    create_admin(t.slug, "desk", pw, "manager", UUID(t.site))
    create_admin(t.slug, "read", pw, "auditor", UUID(t.site))
    t.login("desk", pw)
    assert t.http.get(uri + "&site_id=" + other).status_code == 403
    assert t.http.post(ADMIN + "/exports/sites.xlsx", json={"ids": [other]}).status_code == 409
    t.login("read", pw)
    assert t.http.get(uri).status_code == 403
    assert t.http.post(ADMIN + "/exports/sites.xlsx", json={"ids": [t.site]}).status_code == 403
    assert t.http.get(ADMIN + "/reservations?excel=true").status_code == 403


def test_people_excel_only_selected_visible_members_or_no_download(trial):
    t = trial
    second = t.create_person("PICK02")
    third = t.create_person("PICK03")
    uri = ADMIN + "/people"
    selected = uri + "?excel=true&picked=" + second
    labels, n = opened(t.http.get(selected))
    assert n == 1 and "PICK02" in labels and "PICK03" not in labels and "TEST01" not in labels
    both = selected + "&picked=" + third
    labels, n = opened(t.http.get(both + "&q=PICK"))
    assert n == 2 and {"PICK02", "PICK03"} <= set(labels) and "TEST01" not in labels
    assert t.http.get(both + "&q=PICK02").status_code == 409
    assert t.http.get(selected + "&picked=" + second).status_code == 409
    assert t.http.get(selected + "&picked=" + str(uuid4())).status_code == 409
    assert t.http.get(uri + "?picked=" + second).status_code == 422
    assert t.http.get(selected + ("&picked=" + third) * 25).status_code == 422
    other = t.admin("POST", "/sites", {"name": "미배정 사업장"}, 201)["id"]
    assert t.http.get(selected + "&site_id=" + other).status_code == 409
    pw = secrets.token_urlsafe(20)
    create_admin(t.slug, "read", pw, "auditor", UUID(t.site))
    t.login("read", pw)
    assert t.http.get(selected).status_code == 403
    foreign = Trial(t.http, t.cfg, t.authority)
    assert foreign.http.get(selected + "&picked=" + foreign.person).status_code == 409


def test_selection_server_reloads_do_not_trust_browser_or_cross_org(trial):
    t = trial
    route = ADMIN + "/exports/"

    def download(group, ids, **args):
        return t.http.post(route + group + ".xlsx", json={"ids": ids, "site_id": t.site, **args})

    a = resource(t, name="=SUM(1+2)")
    b = resource(t, name="비선택")
    item = resource(t, "item", name="https://example.org")
    labels, n = opened(download("resources", [a, item]))
    assert (
        n == 2
        and "=SUM(1+2)" in labels
        and "https://example.org" in labels
        and "비선택" not in labels
    )
    assert download("resources", [a, a]).status_code == 409
    assert download("resources", [a], name="조작").status_code == 422
    assert download("resources", [a, str(uuid4())]).status_code == 409
    assert opened(download("sites", [t.site]))[1] == 1
    labels, n = opened(download("devices", [t.device.id]))
    assert n == 1 and "공개 키" not in str(labels) and t.device.id not in labels
    e = event(t)
    assert "로봇 만들기" in opened(download("events", [e["id"]]))[0]
    assert "고등" in opened(download("responses", [e["id"]]))[0]
    assert download("responses", []).status_code == 422
    other = Trial(t.http, t.cfg, t.authority)
    assert other.http.post(route + "resources.xlsx", json={"ids": [b]}).status_code == 409


def test_queue_booking_member_and_application_allowlists(trial):
    t = trial
    options(t)
    member = Browser(t)
    member.signup()
    assert opened(t.http.get(ADMIN + f"/members/{t.site}?excel=true"))[1] == 1
    for endpoint in ("/application-work", "/help-calls", "/desk-visits/" + t.site):
        opened(t.http.get(ADMIN + endpoint + "?excel=true"))
    start = epoch() + 60
    t.admin(
        "POST",
        "/reservations",
        dict(site_id=t.site, user_id=t.person, service="대여 상담", starts=start, ends=start + 360),
        201,
    )
    assert "대여 상담" in opened(t.http.get(ADMIN + "/reservations?excel=true&q=상담"))[0]
    assert opened(t.http.get(ADMIN + "/reservations?excel=true&q=진행"))[1] == 0
    a = resource(t, "item", name="공동 장비")
    data = application(t, "item", a)
    submit(t, data)
    labels, n = opened(t.http.get(ADMIN + f"/applications?kind=item&resource_id={a}&excel=true"))
    assert n == 1 and "공동 장비" in labels and data["contact"]["phone"] not in labels
    assert opened(t.http.get(ADMIN + "/applications?kind=room&excel=true"))[1] == 0
    d = t.pair(t.site, "android", "attendance")[0]
    d.post("help", {"language": "ko"})
    assert "한국어" in opened(t.http.get(ADMIN + "/help-calls?state=waiting&excel=true"))[0]


@pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 DB 필요")
def test_platform_permissions_detail_privacy_and_tenant_delegation(trial):
    t = trial
    base = "/v1/platform"
    assert t.http.get(base + "/organizations?excel=true").status_code == 401
    for endpoint in ("/ota/devices.xlsx", "/feature-usage.xlsx", "/face-approvals?excel=true"):
        assert t.http.get(base + endpoint).status_code == 401
    form = message()
    receipt = t.http.post("/v1/inquiries", json=form).json()["receipt"]
    proof = staff(t)
    labels, n = opened(t.http.get(base + f"/inquiries?receipt={receipt}&excel=true"))
    assert n == 1 and form["organization"] in labels
    assert not any(form[k] in str(labels) for k in ["phone", "email", "name", "message"])
    assert opened(t.http.get(base + f"/organizations?q={t.slug}&excel=true"))[1] == 1
    assert (
        "owner" in opened(t.http.get(base + f"/organizations/{t.org}/administrators?excel=true"))[0]
    )
    labels, n = opened(
        t.http.get(base + "/feature-usage.xlsx", params={"q": "QR 출석", "category": "출석과 예약"})
    )
    assert n == 1 and "QR 출석" in labels
    assert (
        opened(
            t.http.get(
                base + "/feature-usage.xlsx", params={"q": "QR 출석", "category": "회원과 기기"}
            )
        )[1]
        == 0
    )
    labels, n = opened(
        t.http.get(base + "/ota/devices.xlsx", params={"q": t.slug, "status": "unreported"})
    )
    assert n == 1 and "입구" in labels and "확인 기록 없음" in labels
    assert not any(
        str(v) in str(labels) for v in [t.device.id, t.config["code"], t.config["public_key"]]
    )
    assert (
        opened(t.http.get(base + "/ota/devices.xlsx", params={"q": t.slug, "system": "windows"}))[1]
        == 0
    )
    for key in ["", "&status=pending"]:
        path_q = base + f"/face-approvals?org_id={t.org}" + key
        labels, n = opened(t.http.get(path_q + "&excel=true&offset=100"))
        assert n == t.http.get(path_q).json()["total"] and "승인 상태" in labels
    assert "발행 시각" in opened(t.http.get(base + "/ota/history.xlsx"))[0]
    assert "excel.organizations" in opened(t.http.get(base + "/changes?excel=true"))[0]
    creds = enter(t, proof)
    url = path(t.org) + "/people?excel=true"
    assert t.http.get(url, headers=proof).status_code == 403
    assert "TEST01" in opened(t.http.get(url, headers=creds))[0]
    picked = url + "&picked=" + t.person
    assert t.http.get(picked, headers=proof).status_code == 403
    assert "TEST01" in opened(t.http.get(picked, headers=creds))[0]
    assert (
        opened(
            t.http.post(path(t.org) + "/exports/sites.xlsx", headers=creds, json={"ids": [t.site]})
        )[1]
        == 1
    )


def test_audit_device_link_uses_the_same_public_code_in_filters_and_excel(trial, app):
    from tests.test_moveface import connect
    from tests.test_visits import make_service

    t = make_service(trial)
    connect(t, app)
    uri = ADMIN + "/audit"
    display = "device.face_compare"
    title = "얼굴 대조 기기 연결"
    entries = t.http.get(uri).json()
    assert display in {entry["action"] for entry in entries}
    assert "moveface" not in str(entries)
    filtered = t.http.get(uri, params={"action": display}).json()
    assert filtered["total"] == 1 and filtered["actions"][display] == title
    assert "moveface" not in str(filtered)
    for q in (display, title):
        assert t.http.get(uri, params={"q": q}).json()["items"] == filtered["items"]
    assert t.http.get(uri, params={"q": "moveface"}).json()["total"] == 0
    # Existing saved filters can still retrieve the original event without exposing its old code.
    assert t.http.get(uri, params={"action": "device.moveface"}).json() == filtered
    labels, n = opened(t.http.get(uri, params={"action": display, "excel": True}))
    assert n == 1 and display in labels and title in labels and "moveface" not in str(labels)


@pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 DB 필요")
def test_moveface_approval_dates_and_no_key(trial, app):
    from tests.test_moveface import HELLO, connect
    from tests.test_visits import make_service

    t = make_service(trial)
    unit = connect(t, app)
    assert unit.post("moveface-ready", HELLO)["action"] == "pending"
    staff(t)
    uri = "/v1/platform/face-approvals?status=pending&org_id=" + t.org
    row = t.http.get(uri).json()["items"][0]
    labels, n = opened(t.http.get(uri + "&excel=true"))
    assert n == 1 and "출석 미기록" in labels and t.slug + ".face" in labels
    assert "무브페이스" not in str(labels) and "moveface-" not in str(labels)
    assert row["app_version"].removeprefix("moveface-") in labels
    assert t.http.get(uri + "&q=moveface-").json()["total"] == 0
    assert t.http.get(uri + "&q=출석 미기록").json()["total"] == 1
    assert row["revision"] not in labels and row["device_id"] not in labels
    assert opened(t.http.get(uri + "&excel=true&q=ZZ-MISS"))[1] == 0


def test_facility_excel_shares_report_cutoff_and_columns(trial, monkeypatch):
    t = trial
    member, _, _, _, stats = visit(t, monkeypatch)
    labels, n = opened(t.http.get(ADMIN + stats + "&output=xlsx"))
    assert n == 1 and member.profile["name"] not in str(labels)


def test_datetime_is_a_korean_excel_serial_and_code_remains_text():
    doc = sheets.spreadsheet("일시", "time.xlsx", ["시각", "번호"], [[sheets.local(0), "000012"]])
    with ZipFile(BytesIO(doc.body)) as z:
        sheet = ElementTree.fromstring(z.read("xl/worksheets/sheet1.xml"))
        value = sheet.find(".//{*}c[@r='A2']/{*}v")
        assert float(value.text) == 25569 + 9 / 24
        assert sheet.find(".//{*}c[@r='B2']").get("t") == "s"
        assert b"000012" in z.read("xl/sharedStrings.xml")
    assert sheets.local("2026-12-27T15:00:00Z").isoformat() == "2026-12-28T00:00:00"


def test_large_result_rejected_without_truncation():
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc:
        sheets.spreadsheet("검증", "test.xlsx", ["값"], [["x"]] * 10001)
    assert exc.value.status_code == 422
