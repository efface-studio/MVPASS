from datetime import datetime
from io import BytesIO
from zipfile import ZipFile

from facepass.reporting import ZONE
from tests.support import ADMIN
from tests.test_visits import make_service


def test_real_downloads_and_quarter(trial):
    t = make_service(trial)
    t.admin("POST", "/visits", {"site_id": t.site, "user_id": t.person, "confirmed": True}, 201)
    now = datetime.now(ZONE)
    path = f"/performance?year={now.year}&quarter={(now.month - 1) // 3 + 1}&site_id={t.site}"
    preview = t.admin("GET", path)
    assert preview["site"] == "본사"
    assert preview["rows"][0]["total"] == 1
    assert preview["rows"][0]["values"][(now.month - 1) % 3] == 1
    workbook = t.http.get(ADMIN + path + "&output=excel")
    assert workbook.status_code == 200
    with ZipFile(BytesIO(workbook.content)) as book:
        assert "운영 실적 보고서".encode() in book.read("xl/sharedStrings.xml")
        assert b"<f>" not in book.read("xl/worksheets/sheet1.xml")
    doc = t.http.get(ADMIN + path + "&output=pdf")
    assert doc.status_code == 200 and doc.content.startswith(b"%PDF-")
    assert b"/FontFile2" in doc.content and doc.content.rstrip().endswith(b"%%EOF")
    assert t.admin("GET", "/audit")[0]["action"] == "performance.pdf"
    t.admin("GET", "/performance?year=2026&quarter=5", status=422)
