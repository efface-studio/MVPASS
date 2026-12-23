"""Facility statistics. Aggregate checked-in rosters in the tenant database."""

import csv
import io
from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response

from .auth import Admin, admin
from .center_members import CENTER
from .timetable import midnight

router = APIRouter(prefix="/v1/admin/center", tags=["시설 이용 실적"])

BANDS = ("infant", "primary", "middle", "high", "youth", "unknown", "adult")
LABELS = ("유아", "초등", "중등", "고등", "후기", "미확인", "성인")
SEX = ("남", "여")
HEADERS = [
    "날짜",
    "프로그램명",
    "비고·세부내용",
    *[
        f"{group}({gender})" if group == "미확인" else f"{group} {gender}"
        for group in LABELS
        for gender in SEX
    ],
    "유아 계",
    "청소년계",
    "성인 계",
    "총계",
    "입력상태",
]

# All expressions are compiled from constants. No request values enter SQL text.
CROSS = ", ".join(
    f"count(*) FILTER (WHERE age_band='{band}' AND gender='{gender}') AS {band}_{idx}"
    for band in BANDS
    for idx, gender in enumerate(SEX)
)
SOURCE = """
WITH visits AS (
 SELECT v.site_id, w.name AS site, v.resource_id,v.room,v.category,v.program,p.subject,
        p.gender,p.resident,p.age_band,v.application_id,
        (to_timestamp(a.started_at) AT TIME ZONE 'Asia/Seoul')::date AS day
 FROM center_visits v JOIN applications a
    ON (v.org_id,v.site_id,v.application_id)=(a.org_id,a.site_id,a.id)
 JOIN workplaces w ON (v.org_id,v.site_id)=(w.org_id,w.id)
 JOIN center_participants p ON (v.org_id,v.site_id,v.application_id)=(p.org_id,p.site_id,p.application_id)
 WHERE v.org_id=%(org)s AND (%(site)s::uuid IS NULL OR v.site_id=%(site)s)
   AND a.kind='room' AND NOT v.voided AND p.actual AND a.state IN ('in_use','completed')
   AND a.started_at>=%(start)s AND a.started_at<%(stop)s)
"""
ROLLUP = (
    SOURCE
    + f"""
 SELECT CASE WHEN grouping(site_id)=1 THEN 'all' WHEN grouping(category)=1 THEN 'site'
             WHEN grouping(resource_id)=1 THEN 'category' ELSE 'room' END AS level,
        site_id,site,category,resource_id,CASE WHEN grouping(resource_id)=0 THEN max(room) END AS room,
        count(*) AS total,count(DISTINCT subject) AS people,count(DISTINCT application_id) AS visits,
        count(*) FILTER (WHERE resident) AS local, {CROSS}
 FROM visits GROUP BY GROUPING SETS ((),(site_id,site),(site_id,site,category),(site_id,site,category,resource_id))
 ORDER BY site NULLS FIRST,site_id NULLS FIRST,category NULLS FIRST,room NULLS FIRST,resource_id NULLS FIRST"""
)
BY_DAY = (
    SOURCE
    + f"""
 SELECT day,site,program,category,room,count(*) AS total,count(DISTINCT subject) AS people,
        count(*) FILTER (WHERE resident) AS local,{CROSS}
 FROM visits GROUP BY day,site_id,site,resource_id,category,room,program
 ORDER BY day,site,site_id,program,room,resource_id"""
)


def counts(r):
    return [r.pop(f"{band}_{idx}") for band in BANDS for idx in range(len(SEX))]


def safe_cell(value: str):
    # Neutralize formulas even in the presence of a leading BOM or whitespace.
    check = value.replace("\ufeff", "").lstrip()
    return "'" + value if check.startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠")) else value


def csv_file(rows, start: date, end: date):
    stream = io.StringIO(newline="")
    writer = csv.writer(stream)
    writer.writerow(HEADERS)
    for r in rows:
        cross = counts(r)
        detail = (
            f"{r['site']} · {r['category']} · {r['room']} / 실인원 {r['people']}명 / "
            f"중구 {r['local']}명 · 타 지역 {r['total'] - r['local']}명"
        )
        writer.writerow(
            [
                r["day"].isoformat(),
                safe_cell(r["program"]),
                safe_cell(detail),
                *cross,
                sum(cross[:2]),
                sum(cross[2:12]),
                sum(cross[12:]),
                r["total"],
                "정상",
            ]
        )
    return Response(
        stream.getvalue().encode("utf-8-sig"),
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="center-{start}-{end}.csv"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/stats")
def report(
    start: date,
    end: date,
    site_id: UUID | None = None,
    output: Literal["json", "csv"] = "json",
    ctx: Admin = Depends(admin),
):
    ctx.contract.require(CENTER, "room")
    site = ctx.allow_site(site_id)
    if not 0 <= (end - start).days < 366 or start.year < 1970 or end.year > 2100:
        raise HTTPException(422, "조회 기간은 1일부터 366일까지 선택해 주세요.")
    args = {"org": ctx.org, "site": site, "start": midnight(start), "stop": midnight(end) + 86400}
    if output == "csv":
        ctx.audit("center.export", site, site)
        return csv_file(ctx.conn.execute(BY_DAY, args), start, end)
    rows = ctx.conn.execute(ROLLUP, args).fetchall()
    for row in rows:
        row["cross"] = counts(row)
    return {"bands": LABELS, "rows": rows, "start": start, "end": end}
