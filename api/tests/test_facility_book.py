from io import BytesIO
from secrets import token_hex
from uuid import UUID
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from facepass.manage import create_admin
from tests.support import ADMIN
from tests.test_center_stats import visit

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def test_center_book_uses_confirmed_people_and_exact_program_set(trial, monkeypatch):
    t = trial
    member, guest, _, _, stats = visit(t, monkeypatch)
    data = t.admin("GET", stats)
    (name,) = data["programs"]
    url = ADMIN + stats.replace("/stats?", "/workbook?") + "&policy=" + data["selected"]
    settings = {"name": name, "target": 250, "team": 2, "field": "=연습 & 활동", "project": "체험"}

    def save(*items):
        return t.http.post(url, json={"programs": items})

    assert save(settings, settings).status_code == 409
    assert save(dict(settings, name="다른 기관 프로그램")).status_code == 409
    assert save(dict(settings, team=-1)).status_code == 422
    assert (
        t.http.post(
            ADMIN + "/center/workbook?start=2025-12-01&end=2026-01-01&policy=" + data["selected"],
            json={"programs": [settings]},
        ).status_code
        == 422
    )
    response = save(settings)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    with ZipFile(BytesIO(response.content)) as book:

        def sheet(i):
            return book.read(f"xl/worksheets/sheet{i}.xml").decode()

        assert len(ET.fromstring(book.read("xl/workbook.xml")).find(NS + "sheets")) == 15
        assert "xl/sharedStrings.xml" not in book.namelist()
        assert len([k for k in book.namelist() if k.startswith("xl/charts/")]) == 2
        for part in book.namelist():
            raw = book.read(part)
            assert b"#REF!" not in raw and b"#N/A" not in raw
            assert all(person.profile["name"].encode() not in raw for person in (member, guest))
        assert "비고·세부내용" in sheet(6) and "실인원 1명" in sheet(6)
        assert "실인원 1명" not in sheet(5)

        def cell(i, key):
            return ET.fromstring(sheet(i)).find(f".//{NS}c[@r='{key}']")

        assert cell(6, "U3").findtext(NS + "v") == "1"
        assert cell(6, "U3").findtext(NS + "f").endswith("SUM(R3:T3))")
        assert cell(14, "B2").get("t") == "inlineStr"
        assert cell(14, "B2").findtext(NS + "is/" + NS + "t") == settings["field"]
        assert cell(14, "C2").findtext(NS + "is/" + NS + "t") == settings["project"]
        assert cell(14, "E2").findtext(NS + "v") == "250"
        assert cell(6, "A3").findtext(NS + "v") == cell(2, "B3").findtext(NS + "v")
        assert cell(2, "G6").findtext(NS + "v") == "1"
        assert cell(2, "J6").findtext(NS + "v") == "250"
        assert cell(3, "AM12").findtext(NS + "v") == "1"
        assert cell(11, "BE9").findtext(NS + "v") == "1"
        assert "SUMIFS" in sheet(15) and "VLOOKUP" in sheet(3)
    assert t.admin("GET", "/audit")[0]["action"] == "excel.facility"
    other = t.admin("POST", "/sites", {"name": "분관"}, 201)["id"]
    for role, site in (("manager", other), ("auditor", t.site)):
        pw = token_hex(12)
        create_admin(t.slug, role, pw, role, UUID(site))
        t.login(role, pw)
        assert t.admin("GET", stats)["programs"] == []
        assert (
            t.http.post(url + "&site_id=" + str(t.site), json={"programs": [settings]}).status_code
            == 403
        )
