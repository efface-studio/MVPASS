"""Quarterly submissions. Count actual services in Korean time without personal data."""

from datetime import datetime
from io import BytesIO
from pathlib import Path
from threading import Lock
from typing import Literal
from uuid import UUID

import xlsxwriter
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

from .auth import Admin, admin
from .reporting import ZONE
from .sheets import EXCEL_BASE, EXCEL_HEADER, EXCEL_TOTAL

router = APIRouter(prefix="/v1/admin", tags=["운영 실적"])
FONT = "MovePassReport"
font_guard = Lock()
LABELS = {
    "attendance": "출석 건수",
    "reservation": "예약 이용",
    "visitor": "행사 참석자",
    "room": "장소 대관",
    "item": "물품 대여",
    "desk": "현장 입장 인원",
}


def aggregate(ctx: Admin, site: UUID | None, year: int, quarter: int):
    start_month = 3 * (quarter - 1) + 1
    start = datetime(year, start_month, 1, tzinfo=ZONE)
    end = (
        datetime(year + 1, 1, 1, tzinfo=ZONE)
        if quarter == 4
        else start.replace(month=start_month + 3)
    )
    visits = ctx.conn.execute(
        """SELECT purpose AS kind, extract(month FROM day)::int AS month, count(*) AS n
        FROM active_visits WHERE org_id=%s AND (%s::uuid IS NULL OR site_id=%s) AND day>=%s AND day<%s
        AND purpose=ANY(%s) GROUP BY 1,2""",
        (ctx.org, site, site, start.date(), end.date(), ctx.contract.purposes),
    ).fetchall()
    use = ctx.conn.execute(
        """WITH actual AS (
          SELECT a.kind,a.state,a.event_id,a.org_id,a.site_id,
             CASE WHEN v.application_id IS NULL THEN a.starts ELSE a.started_at END AS moment
          FROM applications a LEFT JOIN center_visits v
          ON (a.org_id,a.site_id,a.id)=(v.org_id,v.site_id,v.application_id)
          WHERE v.voided IS NOT TRUE
        )
        SELECT kind, extract(month FROM to_timestamp(moment) AT TIME ZONE 'Asia/Seoul')::int AS month,
        count(*) AS n FROM actual
        WHERE org_id=%s AND (%s::uuid IS NULL OR site_id=%s) AND moment>=%s AND moment<%s
        AND kind=ANY(%s) AND state IN ('in_use','completed') AND (kind!='visitor' OR
        (event_id IS NOT NULL AND state='completed')) GROUP BY 1,2""",
        (ctx.org, site, site, int(start.timestamp()), int(end.timestamp()), ctx.contract.kinds),
    ).fetchall()
    numbers = {(row["kind"], row["month"]): row["n"] for row in visits + use}
    kinds = ctx.contract.purposes + ctx.contract.kinds
    if ctx.contract.has("frontdesk"):
        entries = ctx.conn.execute(
            """WITH records AS (
               SELECT CASE WHEN event_id IS NULL THEN 'desk' ELSE 'visitor' END AS kind,
                 coalesce(e.starts,d.entered) AS moment,d.headcount
               FROM desk_visits d LEFT JOIN events e
                 ON (d.org_id,d.site_id,d.event_id)=(e.org_id,e.site_id,e.id)
               WHERE d.org_id=%s AND (%s::uuid IS NULL OR d.site_id=%s)
                 AND (d.event_id IS NULL OR %s)
            ) SELECT kind,extract(month FROM to_timestamp(moment) AT TIME ZONE 'Asia/Seoul')::int AS month,
              sum(headcount) AS n FROM records WHERE moment>=%s AND moment<%s GROUP BY 1,2""",
            (
                ctx.org,
                site,
                site,
                ctx.contract.has("visitor"),
                int(start.timestamp()),
                int(end.timestamp()),
            ),
        ).fetchall()
        for row in entries:
            key = row["kind"], row["month"]
            numbers[key] = numbers.get(key, 0) + row["n"]
        if any(r["kind"] == "desk" for r in entries):
            kinds.append("desk")
    months = list(range(start_month, start_month + 3))
    rows = []
    for kind in kinds:
        values = [numbers.get((kind, m), 0) for m in months]
        rows.append(
            dict(
                name=LABELS[kind],
                unit="명" if kind in ("visitor", "desk") else "건",
                values=values,
                total=sum(values),
            )
        )
    notes = ["한국 시간 기준으로 집계했습니다."]
    if "desk" in kinds:
        notes.append(
            "현장 입장 인원은 일반 입장과 단체 입장 인원의 합계입니다. 행사 참석은 제외합니다."
        )
    if ctx.contract.has("visitor"):
        notes.append("행사 참석자는 참석 확인을 마친 인원을 행사 시작일에 합산합니다.")
    if ctx.contract.has("facility_visit"):
        notes.append(
            "공간 이용은 실제 시작일 기준으로 한 건씩, 물품 대여는 예정 시작일 기준으로 집계합니다."
        )
    elif {"room", "item"}.intersection(ctx.contract.kinds):
        notes.append("대관·대여는 사용을 시작한 신청을 예정 시작일 기준으로 한 건씩 셉니다.")
    return dict(
        organization=ctx.organization,
        site=ctx.workplace(site)["name"] if site else "전체 사업장",
        period=f"{year}년 {quarter}분기",
        months=months,
        rows=rows,
        notes=notes,
        generated=datetime.now(ZONE).strftime("%Y.%m.%d %H:%M"),
    )


def table(report: dict):
    yield ["구분", "단위", *[f"{m}월" for m in report["months"]], "합계"]
    for row in report["rows"]:
        yield [row["name"], row["unit"], *row["values"], row["total"]]


def excel(report: dict) -> bytes:
    out = BytesIO()
    with xlsxwriter.Workbook(
        out, {"in_memory": True, "strings_to_urls": False, "strings_to_formulas": False}
    ) as book:
        sheet = book.add_worksheet("분기 실적")
        sheet.hide_gridlines(2)
        sheet.set_paper(9)
        sheet.fit_to_pages(1, 1)
        sheet.center_horizontally()
        sheet.set_column(0, 0, 23)
        sheet.set_column(1, 1, 9)
        sheet.set_column(2, 5, 14)
        base = EXCEL_BASE
        title = book.add_format({**EXCEL_HEADER, "bg_color": "#1F4E78", "font_size": 18})
        meta = book.add_format({**base, "font_size": 11, "text_wrap": True})
        header = book.add_format(EXCEL_HEADER)
        month = book.add_format({**EXCEL_HEADER, "bg_color": "#C65911"})
        summary = book.add_format({**EXCEL_HEADER, "bg_color": "#548235"})
        headings = [header, header, month, month, month, summary]
        cell = {
            **base,
            "border": 1,
            "border_color": "#CCD9E9",
            "align": "center",
            "num_format": "#,##0",
        }
        value = book.add_format(cell)
        total = book.add_format({**cell, **EXCEL_TOTAL})
        for n, content in enumerate(
            ["운영 실적 보고서", report["organization"], report["site"], report["period"]]
        ):
            sheet.merge_range(n, 0, n, 5, content, title if n == 0 else meta)
            sheet.set_row(n, 48 if n else 56)
        for i, row in enumerate(table(report), 5):
            sheet.set_row(i, 34)
            for j, item in enumerate(row):
                sheet.write(i, j, item, headings[j] if i == 5 else total if j == 5 else value)
        for i, note in enumerate(
            [*report["notes"], "생성 일시  " + report["generated"]], 7 + len(report["rows"])
        ):
            sheet.merge_range(i, 0, i, 5, note, meta)
            sheet.set_row(i, 30)
        sheet.freeze_panes(6, 2)
    return out.getvalue()


def pdf(report: dict) -> bytes:
    with font_guard:
        if FONT not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(
                TTFont(
                    FONT, str(Path(__file__).resolve().parents[1] / "fonts" / "MovePassReport.ttf")
                )
            )
    out = BytesIO()
    doc = Canvas(out, pagesize=A4)
    doc.setTitle(report["period"] + " 운영 실적 보고서")
    doc.setAuthor("MVPASS")
    ink = "#182439"
    muted = "#536379"
    accent = "#1747D5"

    def text(x, y, content, size=11, color=ink, right=False):
        doc.setFont(FONT, size)
        doc.setFillColor(HexColor(color))
        (doc.drawRightString if right else doc.drawString)(x, y, content)

    def rule(y):
        doc.setStrokeColor(HexColor("#CFD7E3"))
        doc.line(44, y, 551, y)

    text(44, 778, "MVPASS", 15, accent)
    text(551, 778, report["period"], 13, ink, True)
    rule(757)
    text(44, 702, "운영 실적 보고서", 25)
    y = 663
    for key, label in (("organization", "기관"), ("site", "사업장")):
        text(44, y, label, 11, muted)
        line = ""
        for char in report[key]:
            if doc.stringWidth(line + char, FONT, 12) > 432:
                text(112, y, line, 12)
                line = ""
                y -= 19
            line += char
        text(112, y, line, 12)
        y -= 24
    y -= 26
    for i, row in enumerate(table(report)):
        if not i:
            doc.setFillColor(HexColor("#EDF3FC"))
            doc.rect(44, y - 13, 507, 39, fill=1, stroke=0)
        for j, value in enumerate(row):
            text(
                (57, 189, 273, 359, 444, 536)[j],
                y,
                f"{value:,}" if isinstance(value, int) else value,
                11,
                accent if j == 5 else ink,
                j > 0,
            )
        rule(y - 13)
        y -= 41
    for note in report["notes"]:
        text(44, y - 20, note, 10, muted)
        y -= 19
    rule(83)
    text(44, 61, "생성 일시  " + report["generated"], 10, muted)
    text(551, 61, "1 / 1", 10, muted, True)
    doc.save()
    return out.getvalue()


@router.get("/performance")
def performance(
    year: int = Query(ge=2000, le=2100),
    quarter: int = Query(ge=1, le=4),
    output: Literal["preview", "pdf", "excel"] = "preview",
    site_id: UUID | None = None,
    ctx: Admin = Depends(admin),
):
    ctx.contract.require_any("report_pdf", "report_excel")
    site = ctx.allow_site(site_id)
    if output != "preview":
        ctx.contract.require("report_" + output)
        if ctx.role == "auditor":
            raise HTTPException(403, "조회 전용 계정은 다운로드할 수 없습니다.")
    report = aggregate(ctx, site, year, quarter)
    if output == "preview":
        return report
    is_pdf = output == "pdf"
    name = f"mvpass-{year}-Q{quarter}." + ("pdf" if is_pdf else "xlsx")
    ctx.audit("performance." + output, site, site)
    return Response(
        pdf(report) if is_pdf else excel(report),
        media_type="application/pdf"
        if is_pdf
        else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )
