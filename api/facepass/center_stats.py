"""Facility statistics. Aggregate checked-in rosters in the tenant database."""

import csv
import hashlib
import io
import json
from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response

from . import facility_book, sheets
from .auth import Admin, admin
from .service_policy import DEFAULT_LIMITS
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
        p.gender,p.resident,p.age_band,v.application_id,v.area,v.age_limits,
        (to_timestamp(a.started_at) AT TIME ZONE 'Asia/Seoul')::date AS day
 FROM center_visits v JOIN applications a
    ON (v.org_id,v.site_id,v.application_id)=(a.org_id,a.site_id,a.id)
 JOIN workplaces w ON (v.org_id,v.site_id)=(w.org_id,w.id)
 JOIN center_participants p ON (v.org_id,v.site_id,v.application_id)=(p.org_id,p.site_id,p.application_id)
 WHERE v.org_id=%(org)s AND (%(site)s::uuid IS NULL OR v.site_id=%(site)s)
   AND a.kind='room' AND NOT v.voided AND p.actual AND a.state IN ('in_use','completed')
   AND a.started_at>=%(start)s AND a.started_at<%(stop)s
   AND (%(area)s::text IS NULL OR (v.area=%(area)s AND v.age_limits=%(limits)s::int[])))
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


def group_key(area, limits):
    return hashlib.sha256(json.dumps([area, list(limits)]).encode()).hexdigest()[:24]


def report_labels(limits, center):
    if center:
        return LABELS
    return [
        f"{limits[0]}세 이하",
        *[
            f"{start + 1}~{end}세" if start + 1 != end else f"{end}세"
            for start, end in zip(limits[:-1], limits[1:], strict=True)
        ],
        "미확인",
        f"{limits[-1] + 1}세 이상",
    ]


def usage_note(r, area):
    return (
        f"{r['site']} · {r['category']} · {r['room']} / 실인원 {r['people']}명 / "
        f"{area} {r['local']}명 · 타 지역 {r['total'] - r['local']}명"
    )


def csv_file(rows, start: date, end: date, area, labels, center, *, excel=False):
    stream = io.StringIO(newline="")
    writer = csv.writer(stream)
    matrix = []

    def write(row):
        if excel:
            matrix.append(row)
        else:
            writer.writerow([safe_cell(cell) if isinstance(cell, str) else cell for cell in row])

    write(
        HEADERS
        if center
        else [
            "날짜",
            "지점",
            "분류",
            "공간",
            "프로그램",
            "거주 기준",
            "지역 내",
            "타 지역",
            "실인원",
            "연인원",
            *[f"{label} {gender}" for label in labels for gender in SEX],
        ]
    )
    for r in rows:
        cross = counts(r)
        if not center:
            write(
                [
                    r["day"].isoformat(),
                    *[r[key] for key in ("site", "category", "room", "program")],
                    area,
                    r["local"],
                    r["total"] - r["local"],
                    r["people"],
                    r["total"],
                    *cross,
                ]
            )
            continue
        detail = usage_note(r, area)
        write(
            [
                r["day"].isoformat(),
                r["program"],
                detail,
                *cross,
                sum(cross[:2]),
                sum(cross[2:12]),
                sum(cross[12:]),
                r["total"],
                "정상",
            ]
        )
    if excel:
        return sheets.spreadsheet(
            "시설 이용 실적", f"center-{start}-{end}.xlsx", matrix[0], matrix[1:]
        )
    return Response(
        stream.getvalue().encode("utf-8-sig"),
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="center-{start}-{end}.csv"',
            "Cache-Control": "no-store",
        },
    )


def report_scope(ctx, site, start, end, policy):
    args = {"org": ctx.org, "site": site, "start": midnight(start), "stop": midnight(end) + 86400}
    rules = ctx.contract.operations
    versions = ctx.conn.execute(
        SOURCE
        + """
        SELECT area,age_limits,count(*) total FROM visits GROUP BY area,age_limits
        ORDER BY max(day) DESC,area,age_limits""",
        {**args, "area": None, "limits": None},
    ).fetchall()
    active = group_key(rules.area, rules.age_limits)
    policies = []
    for item in versions:
        key = group_key(item["area"], item["age_limits"])
        policies.append({**item, "key": key, "current": key == active})
    if not policies:
        policies.append(
            {
                "key": active,
                "area": rules.area,
                "age_limits": rules.age_limits,
                "current": True,
                "total": 0,
            }
        )
    policies.sort(key=lambda p: not p["current"])
    chosen = next((p for p in policies if p["key"] == policy), None) if policy else policies[0]
    if not chosen:
        raise HTTPException(409, "집계 기준이 바뀌었습니다. 조회 기간과 기준을 다시 선택해 주세요.")
    limits = chosen["age_limits"]
    args.update(area=chosen["area"], limits=list(limits))
    center = rules.report_format == "center" and tuple(limits) == DEFAULT_LIMITS
    labels = report_labels(limits, center)
    return args, policies, chosen, center, labels


@router.post("/workbook")
def workbook(
    plan: facility_book.Plan,
    start: date,
    end: date,
    policy: str,
    site_id: UUID | None = None,
    ctx: Admin = Depends(admin),
):
    ctx.contract.require("facility_report", "room", "facility_csv")
    sheets.require(ctx)
    site = ctx.allow_site(site_id)
    if not 1970 <= start.year <= 2100 or start.year != end.year or start > end:
        raise HTTPException(422, "같은 연도 안에서 조회 기간을 선택해 주세요.")
    args, _, chosen, center, _ = report_scope(ctx, site, start, end, policy)
    if not center:
        raise HTTPException(422, "통합 실적은 센터 양식의 연령 구간을 사용하는 기록만 지원합니다.")
    rows = ctx.conn.execute(BY_DAY + " LIMIT 10001", args).fetchall()
    sheets.check_limit(len(rows))
    records = []
    for row in rows:
        cross = counts(row)
        if sum(cross) != row["total"]:
            raise HTTPException(409, "연령 또는 성별 집계가 일치하지 않습니다.")
        records.append([row["day"], row["program"], usage_note(row, chosen["area"]), *cross])
    response = facility_book.integrated(ctx.organization, start, end, records, plan)
    ctx.audit("excel.facility", site, site)
    return response


@router.get("/stats")
def report(
    start: date,
    end: date,
    site_id: UUID | None = None,
    output: Literal["json", "csv", "xlsx"] = "json",
    policy: str | None = None,
    ctx: Admin = Depends(admin),
):
    ctx.contract.require("facility_report", "room")
    if output in ("csv", "xlsx"):
        ctx.contract.require("facility_csv")
    if output == "xlsx":
        sheets.require(ctx)
    site = ctx.allow_site(site_id)
    if not 0 <= (end - start).days < 366 or start.year < 1970 or end.year > 2100:
        raise HTTPException(422, "조회 기간은 1일부터 366일까지 선택해 주세요.")
    args, policies, chosen, center, labels = report_scope(ctx, site, start, end, policy)
    if output == "xlsx":
        ctx.audit("excel.facility", site, site)
        return csv_file(
            ctx.conn.execute(BY_DAY + " LIMIT 10001", args),
            start,
            end,
            chosen["area"],
            labels,
            center,
            excel=True,
        )
    if output == "csv":
        ctx.audit("center.export", site, site)
        return csv_file(ctx.conn.execute(BY_DAY, args), start, end, chosen["area"], labels, center)
    rows = ctx.conn.execute(ROLLUP, args).fetchall()
    programs = []
    if (
        center
        and ctx.contract.has("facility_csv")
        and ctx.contract.has("xlsx")
        and ctx.role != "auditor"
    ):
        programs = [
            r["program"]
            for r in ctx.conn.execute(
                SOURCE + " SELECT DISTINCT program FROM visits ORDER BY program LIMIT 121", args
            )
        ]
    for row in rows:
        row["cross"] = counts(row)
    return {
        "policies": policies,
        "selected": chosen["key"],
        "area": chosen["area"],
        "format": "center" if center else "general",
        "programs": programs,
        "teams": facility_book.TEAMS if programs else [],
        "bands": labels,
        "rows": rows,
        "start": start,
        "end": end,
    }
