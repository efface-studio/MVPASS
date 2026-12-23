"""Counts are derived from visits, never reservations or requested headcounts."""

import csv
import io
from datetime import date
from secrets import token_hex
from uuid import UUID

import pytest

from facepass import center_members, center_review, center_spaces
from facepass.manage import create_admin
from tests.test_center_desk import at, by_number
from tests.test_center_members import db, enable, join, profile
from tests.test_center_spaces import request, slot, space
from tests.test_desk import station


def visit(t, patch):
    enable(t)
    guest = join(t, "other", "백동행", details=dict(profile(27), gender="남", resident=False))
    b = join(t)
    room = space(t)
    start = slot(t, patch)
    day = center_members.today(start)
    stats = f"/center/stats?start={day}&end={day}"
    usage = f"/center/{t.site}/usage"
    a = b.send("POST", "applications", request(b, room, start), 201)
    assert t.admin("GET", stats)["rows"][0]["total"] == 0
    assert t.admin("GET", usage + f"?day={day}")[0]["actual"] == 0
    at(patch, start + 10)
    desk = by_number(station(t), b)
    desk.go("열린방")
    desk.go("실제 이용자 1명 확인")
    desk.go("이용 시작")
    path = usage + "/" + a["id"]
    at(patch, start + 1200)
    patch.setattr(center_review, "epoch", lambda: start + 1200)
    t.admin("GET", path, status=409)
    t.admin("POST", path + "/finish")
    row = t.admin("GET", usage + f"?day={day}")[0]
    assert row["state"] == "completed" and row["planned"] == row["actual"] == 1
    assert b.profile["name"] not in str(row)
    return b, guest, start, path, stats


def export(t, stats):
    r = t.http.get("/v1/admin" + stats + "&output=csv")
    assert r.status_code == 200 and r.content.startswith(b"\xef\xbb\xbf")
    return list(csv.reader(io.StringIO(r.content.decode("utf-8-sig"))))


def fields(row):
    return {k: row[k] for k in ["version", "resource_id", "started_at", "finished_at"]}


def test_center_rollup_csv_and_correction(trial, monkeypatch):
    t = trial
    b, guest, start, path, stats = visit(t, monkeypatch)
    report = t.admin("GET", stats)
    assert [r["level"] for r in report["rows"]] == ["all", "site", "category", "room"]
    assert all(r["people"] == r["total"] == r["local"] == r["visits"] == 1 for r in report["rows"])
    header, line = export(t, stats)
    assert len(header) == len(line) == 22 and header[:3] == ["날짜", "프로그램명", "비고·세부내용"]
    assert line[10] == "1" and line[17:] == ["0", "1", "0", "1", "정상"]
    assert b.number not in str(line) and b.profile["name"] not in str(line)
    details = t.admin("GET", path)
    keep = {"key": details["attendees"][0]["key"]}
    add = dict(number=guest.number, name=guest.profile["name"])
    correction = {
        **fields(details),
        "attendees": [keep, add],
        "reason": "현장 명단 추가",
        "finished_at": start + 950,
    }
    update = path + "/correction"
    t.admin("POST", update, dict(correction, attendees=[keep, keep]), 422)
    t.admin("POST", update, dict(correction, finished_at=start + 9999), 422)
    t.admin("POST", update, dict(correction, attendees=[{"key": "f" * 64}]), 422)
    t.admin("POST", update, correction)
    t.admin("POST", update, correction, 409)
    new = t.admin("GET", path)
    change = new["history"][0]
    assert change["reason"] == correction["reason"]
    assert len(change["before"]["attendees"]) == 1 and len(change["after"]["attendees"]) == 2
    assert guest.number not in str(new) and guest.profile["name"] not in str(new)
    with db() as conn:
        box = conn.execute(
            "SELECT detail_box FROM fp.center_corrections WHERE org_id=%s", (t.org,)
        ).fetchone()[0]
        assert correction["reason"].encode() not in box
    line = export(t, stats)[1]
    assert line[15] == "1" and line[17:] == ["0", "1", "1", "2", "정상"]
    total = t.admin("GET", stats)["rows"][0]
    assert (
        total["total"] == 2
        and total["local"] == 1
        and total["people"] == 2
        and total["visits"] == 1
    )
    t.admin("POST", update, dict(**fields(new), reason="오접수", void=True, attendees=[]))
    assert len(export(t, stats)) == 1
    removed = t.admin("GET", path)
    assert removed["voided"] and len(removed["history"]) == 2
    t.admin("POST", update, dict(**fields(removed), reason="재확인", attendees=[add]))
    assert export(t, stats)[1][17:] == ["0", "0", "1", "1", "정상"]


def test_center_statistics_unique_and_scope(trial, monkeypatch):
    t = trial
    b, _, start, path, stats = visit(t, monkeypatch)
    new = t.admin(
        "POST",
        "/resources",
        dict(
            site_id=t.site,
            kind="room",
            name="두번째",
            units=3,
            center=dict(category="체육실", program="=수식 테스트", max_hours=1),
        ),
        201,
    )
    at(monkeypatch, start + 1250)
    desk = by_number(station(t), b)
    desk.go("두번째")
    desk.go("11:00까지")
    desk.go("실제 이용자 1명 확인")
    desk.go("이용 시작")
    assert any(row[1] == "'=수식 테스트" for row in export(t, stats))
    report = t.admin("GET", stats)
    assert [r["level"] for r in report["rows"]] == [
        "all",
        "site",
        "category",
        "room",
        "category",
        "room",
    ]
    assert report["rows"][0]["people"] == 1 and report["rows"][0]["total"] == 2
    data = t.admin("GET", path)
    t.admin(
        "POST",
        path + "/correction",
        dict(
            fields(data),
            resource_id=new["id"],
            reason="이용 공간 수정",
            attendees=[{"key": data["attendees"][0]["key"]}],
        ),
    )
    assert len(t.admin("GET", stats)["rows"]) == 4
    second = t.admin("POST", "/sites", {"name": "분관"}, 201)["id"]
    for role, site in [("manager", t.site), ("auditor", second)]:
        pw = token_hex(12)
        create_admin(t.slug, role, pw, role, UUID(site))
        t.login(role, pw)
        t.admin("GET", path, status=403)
        data_body = dict(**fields(data), reason="허용되지 않는 정정", attendees=[])
        t.admin("POST", path + "/correction", data_body, 403)
        if site == second:
            assert t.admin("GET", stats)["rows"][0]["total"] == 0
            t.admin("GET", stats + "&site_id=" + t.site, status=403)
            t.admin("GET", stats + "&site_id=" + t.site + "&output=csv", status=403)
            t.admin(
                "GET",
                path.rsplit("/", 1)[0] + "?day=" + str(center_members.today(start)),
                status=403,
            )


@pytest.mark.parametrize(
    "years,expected",
    [
        (7, "infant"),
        (8, "primary"),
        (13, "primary"),
        (14, "middle"),
        (16, "middle"),
        (17, "high"),
        (19, "high"),
        (20, "youth"),
        (24, "youth"),
        (25, "adult"),
    ],
)
def test_actual_age_at_use(years, expected):
    assert center_spaces.band(date(2000, 1, 1), date(2000 + years, 1, 1)) == expected
