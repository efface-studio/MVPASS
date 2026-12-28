"""Exercise exported sheets, not just the route or content type."""

import os
import secrets
from datetime import datetime
from io import BytesIO
from uuid import UUID
from xml.etree import ElementTree
from zipfile import ZipFile

import psycopg
import pytest

from facepass import insights
from facepass.db import bind
from facepass.manage import create_admin
from tests.support import ADMIN
from tests.test_applications import application, submit
from tests.test_clubs import REASON, admit, club
from tests.test_inquiries import PUBLIC, message
from tests.test_operator_workspace import enter, path
from tests.test_platform_console import BASE, change, staff
from tests.test_web_members import Browser


def read_book(response):
    assert response.status_code == 200, response.status_code
    assert "no-store" in response.headers["cache-control"]
    assert "spreadsheetml.sheet" in response.headers["content-type"]
    result = {}
    with ZipFile(BytesIO(response.content)) as book:
        strings = [
            s.text
            for s in ElementTree.fromstring(book.read("xl/sharedStrings.xml")).findall(".//{*}t")
        ]
        tabs = ElementTree.fromstring(book.read("xl/workbook.xml")).findall(".//{*}sheet")
        for number, tab in enumerate(tabs, 1):
            xml = ElementTree.fromstring(book.read(f"xl/worksheets/sheet{number}.xml"))
            assert xml.find(".//{*}f") is None and xml.find(".//{*}hyperlink") is None
            assert xml.find(".//{*}autoFilter") is not None
            rows = []
            for row in xml.findall(".//{*}row"):
                values = []
                for c in row.findall("{*}c"):
                    v = c.findtext("{*}v")
                    values.append(
                        None if v is None else strings[int(v)] if c.get("t") == "s" else float(v)
                    )
                rows.append(values)
            result[tab.get("name")] = [dict(zip(rows[0], row, strict=True)) for row in rows[1:]]
    return result


def test_club_rolls_keep_original_members_by_month_and_exclude_notes(trial):
    t = trial
    member = Browser(t).active()
    a, c = club(t)
    admit(t, member, a, c)
    url = a + "/manage/sessions"

    def create(day, title):
        return url + "/" + t.admin("POST", url, {"day": day, "title": title}, 201)["id"]

    one = create("2026-01-31", "=SUM(1,2)")
    mark = {"user_id": member.person, "status": "excused", "note": "내부메모비공개"}
    t.admin("PUT", one, {"revision": 1, "marks": [mark]}, 204)
    second = Browser(t, "later").active()
    admit(t, second, a, c)
    create("2026-02-01", "이월")
    create("2026-01-01", "모임")
    different, _ = club(t, "다른 동아리")
    xlsx = ADMIN + one + "/export.xlsx"
    assert t.http.get(xlsx + "?revision=1").status_code == 409
    r = read_book(t.http.get(xlsx + "?revision=2"))["동아리 활동 출석부"]
    assert len(r) == 1 and r[0]["활동 이름"] == "=SUM(1,2)" and r[0]["출석 상태"] == "인정 결석"
    assert "내부메모비공개" not in str(r) and "메모" not in r[0]
    stats = ADMIN + a + "/manage/month.xlsx?month="
    jan = read_book(t.http.get(stats + "2026-01"))
    by_member = jan["회원별 출석"]
    by_activity = jan["활동별 출석"]
    assert len(by_member) == len(by_activity) == 2
    assert [row["명단 인원"] for row in by_activity] == [2, 1]
    assert sorted(row["활동 수"] for row in by_member) == [1, 2]
    for status, n in [("미확인", 2), ("인정 결석", 1), ("결석", 0)]:
        assert sum(r[status] for r in by_member) == sum(r[status] for r in by_activity) == n
    assert "이월" not in str(jan) and "내부메모비공개" not in str(jan)
    assert not read_book(t.http.get(stats + "2026-03"))["활동별 출석"]
    for bad in ("2026-00", "2026-13", "0000-03", "2026-3"):
        assert t.http.get(stats + bad).status_code == 422
    assert t.http.get(xlsx.replace(a, different) + "?revision=2").status_code == 404
    assert t.admin("GET", "/visits")["total"] == 0
    member.send("GET", c + "/manage/month.xlsx?month=2026-01", expect=404)


def test_club_lists_limit_scope_and_exclude_review_text(trial):
    t = trial
    approved = Browser(t).active()
    a, c = club(t)
    admit(t, approved, a, c)
    pending = Browser(t, "joined").active()
    pending.send("POST", c + "/join", REASON, 201)
    other, _ = club(t, "다른 동아리")
    catalog = ADMIN + "/clubs/" + t.site + "?excel=true&offset=100"
    directory = "/manage/directory.xlsx?view="
    urls = [catalog, ADMIN + a + directory + "reviews", ADMIN + a + directory + "members"]
    index = read_book(t.http.get(catalog))["동아리 목록"]
    assert len(index) == 2
    target = next(r for r in index if r["동아리"] == "리듬 밴드")
    assert target["동아리원 수"] == target["심사 대기"] == 1
    reviews = read_book(t.http.get(urls[1]))["동아리 가입 심사"]
    assert [r["심사 상태"] for r in reviews] == ["심사 중", "승인"]
    assert REASON["motivation"] not in str(reviews)
    assert all("사유" not in k and "동기" not in k for k in reviews[0])
    members = read_book(t.http.get(urls[2]))["동아리원 명단"]
    assert len(members) == 1 and members[0]["역할"] == "회원"
    assert members[0]["회원 이름"] == approved.profile["name"]
    assert not read_book(t.http.get(ADMIN + other + directory + "members"))["동아리원 명단"]
    assert t.http.get(ADMIN + a + directory + "notes").status_code == 422
    pending.send("GET", c + directory + "members", expect=404)
    headers = staff(t)
    url = BASE + "/organizations/" + t.org
    org = t.http.get(url, headers=headers).json()["organization"]
    features = [f for f in org["features"] if f != "xlsx"]
    assert t.http.put(url, json=change(org, features=features), headers=headers).status_code == 200
    t.login()
    t.admin("GET", a + "/manage")
    for route in [*urls, ADMIN + a + "/manage/month.xlsx?month=2026-03"]:
        assert t.http.get(route).status_code == 403


def test_full_korean_calendar_month_same_source_in_list_and_workbook(trial, monkeypatch):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2027, 1, 1, 0, 0, 0, tzinfo=tz)

    monkeypatch.setattr(insights, "datetime", Clock)
    url = "/dashboard/trends"
    t = trial
    request = "start=2026-12-01&end=2026-12-31&compare=2026-08-01"

    def stamp(text):
        return int(datetime.fromisoformat(text + "+09:00").timestamp())

    for raw in [
        "2026-08-01T00:00",
        "2026-08-31T23:59:59",
        "2026-09-01T00:00",
        "2026-11-30T23:59:59",
        "2026-12-01T00:00",
        "2026-12-31T23:59:59",
        "2027-01-01T00:00",
    ]:
        ref = submit(t, application(t))
        with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
            bind(db, UUID(t.org))
            db.execute(
                "UPDATE fp.applications SET submitted_at=%s WHERE org_id=%s AND id=%s",
                (stamp(raw), t.org, ref),
            )
    data = t.admin("GET", url + "?" + request)
    assert data["prior_start"] == "2026-08-01" and data["partial"] is False
    assert data["as_of"] == stamp("2026-12-31T23:59:59")
    assert len(data["daily"]) == 31
    assert data["daily"] == data["prior_daily"] == [{"visitor": 1}] + [{}] * 29 + [{"visitor": 1}]
    detail = url + "/records?" + request + "&metric=visitor&"
    for q, n in [
        ("point=0", 1),
        ("point=30", 1),
        ("axis=hour&point=0", 1),
        ("axis=hour&point=1", 0),
        ("axis=weekday&point=3", 1),
        ("place=본사", 2),
        ("place=별관", 0),
    ]:
        result = t.admin("GET", detail + q)
        assert result["total"] == n
        assert "가상 신청자" not in str(result)
    t.admin("GET", detail + "point=31", status=422)
    for invalid in [
        "start=2026-12-01",
        "end=2026-12-01",
        "start=2025-01-01&end=2026-12-10",
        "start=2026-12-01&end=2026-11-30",
        "start=2027-01-01&end=2027-01-02",
        "compare=2026-12-31",
        "compare=0001-01-01",
        "snapshot=30",
        "snapshot=9999999999999999999",
    ]:
        t.admin("GET", url + "?" + invalid, status=422)
    today = t.admin("GET", url + "?days=1")
    assert today["partial"] and today["daily"] == [{"visitor": 1}] and today["previous"] == {}
    excel = read_book(
        t.http.get(ADMIN + url + "?" + request + "&axis=hour&metric=visitor&excel=true")
    )
    assert list(excel)[:3] == ["통계 요약", "조회 조건", "시간대별"]
    summary = excel["통계 요약"][0]
    assert summary["조회 기간"] == summary["비교 기간"] == 2
    for key, n in [("일별", 31), ("요일별", 7), ("시간대별", 24)]:
        actual = [r for r in excel[key] if r["지표"] == "행사 신청"]
        assert (
            len(actual) == n
            and sum(r["조회 기간"] for r in actual) == 2
            and sum(r["비교 기간"] for r in actual) == 2
        )
    assert excel["사업장별"][0]["조회 비중 (%)"] == 100
    assert "가상 신청자" not in str(excel) and t.person not in str(excel)


def test_chart_permission_and_status_filters_use_the_same_site(trial):
    t = trial
    url = "/dashboard/trends"
    detail = url + "/records?metric="
    t.admin("POST", "/visits", {"site_id": t.site, "user_id": t.person, "confirmed": True}, 201)
    submit(t, application(t))
    r = t.admin("GET", url)
    state = next(iter(r["groups"]["applications"]))
    for key in ["attendance", "methods&segment=operator", "applications&segment=" + state]:
        rec = t.admin("GET", detail + key)
        assert rec["total"] == 1 and t.person not in str(rec) and "seal" not in str(rec)
    assert t.admin("GET", detail + "methods&segment=qr")["total"] == 0
    t.admin("GET", detail + "organizations", status=403)
    second = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    pwd = secrets.token_urlsafe(20)
    create_admin(t.slug, "restricted", pwd, "manager", UUID(second))
    create_admin(t.slug, "auditor", pwd, "auditor", UUID(t.site))
    t.login("restricted", pwd)
    assert t.admin("GET", detail + "attendance&place=본사")["total"] == 0
    t.admin("GET", detail + "attendance&site_id=" + t.site, status=403)
    t.admin("GET", url + "?excel=true&site_id=" + t.site, status=403)
    book = read_book(t.http.get(ADMIN + url + "?excel=true"))
    assert "본사" not in str(book) and "별관" in str(book)
    t.login("auditor", pwd)
    assert t.admin("GET", url)["daily"][-1]["attendance"] == 1
    t.admin("GET", detail + "attendance", status=403)
    t.admin("GET", url + "?excel=true", status=403)


@pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 테스트 DB 필요")
def test_operator_trends_and_authorized_tenant_exports(trial):
    t = trial
    op = staff(t)
    url = BASE + "/overview/trends"
    lead = message()
    assert t.http.post(PUBLIC, json=lead).status_code == 201
    data = t.http.get(url, headers=op).json()
    for group in ["inquiries", "plans", "availability"]:
        for segment, count in data["groups"][group].items():
            resp = t.http.get(url + "/records?metric=" + group + "&segment=" + segment, headers=op)
            assert resp.status_code == 200 and resp.json()["total"] == count
            assert all(lead[k] not in resp.text for k in ("phone", "email", "organization", "name"))
    book = read_book(t.http.get(url + "?excel=true&metric=inquiries&axis=weekday", headers=op))
    assert list(book)[2] == "요일별" and "사업장별" not in book
    assert all(lead[k] not in str(book) for k in ("phone", "email", "name", "organization"))
    assert book["통계 요약"][0]["조회 기간"] == sum(r.get("inquiries", 0) for r in data["daily"])
    assert t.http.get(url + "/records?metric=attendance", headers=op).status_code == 403
    h = enter(t, op)
    scoped = path(t.org) + "/dashboard/trends"
    assert "사업장별" in read_book(t.http.get(scoped + "?excel=true", headers=h))
    assert t.http.get(scoped + "/records?metric=attendance", headers=h).json()["total"] == 0
