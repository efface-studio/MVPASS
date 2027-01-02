"""Fill the clean center layout. Only this bundled form is parsed, never uploads."""

import re
from collections import Counter, defaultdict
from datetime import date
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import HTTPException, Response
from pydantic import Field

from .schema import Data

LAYOUT = Path(__file__).with_name("facility_layout.xlsx")
TEAMS = ("청소년센터", "참여플랫폼조성팀", "미래인재지원팀", "교육문화팀", "진로직업체험지원센터")
INPUTS = ("청소년센터", "참여플랫폼", "미래인재", "교육문화", "진로센터")
LAST = 3001
COLS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"


class Program(Data):
    name: str = Field(min_length=1, max_length=160)
    field: str = Field(default="시설 이용", max_length=80)
    project: str = Field(default="공간 이용", max_length=80)
    team: int = Field(ge=0, lt=len(TEAMS), strict=True)
    target: int | None = Field(default=None, ge=0, le=999999999, strict=True)


class Plan(Data):
    programs: list[Program] = Field(min_length=1, max_length=120)


def serial(day):
    return (day - date(1899, 12, 30)).days


def text(s):
    return escape(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", s))


def value(item):
    if isinstance(item, int):
        return f"><v>{item}</v></c>"
    # Explicit strings prevent user input from becoming formulas or links.
    safe = re.sub(r"_(?=x[0-9a-fA-F]{4}_)", "_x005F_", text(item))
    return ' t="inlineStr"><is><t xml:space="preserve">' + safe + "</t></is></c>"


def fill(xml, cells):
    def insert(match):
        if match[2] not in cells:
            return match[0]
        return match[1] + value(cells.pop(match[2]))

    filled = re.sub(r'(<c r="([A-Z]+\d+)"(?: s="\d+")?)/>', insert, xml)
    if cells:
        raise ValueError("실적 양식의 입력 셀을 확인하세요.")
    return filled


def input_row(n, row):
    result = []
    numbers = row[3:]
    for col, style in enumerate([187, 188, 189] + [190, 191] * 7):
        result.append(f'<c r="{COLS[col]}{n}" s="{style}"' + (value(row[col]) if row else "/>"))
    for col, source, count in (
        ("R", "D{0}:E{0}", sum(numbers[:2])),
        ("S", "F{0}:O{0}", sum(numbers[2:12])),
        ("T", "P{0}:Q{0}", sum(numbers[12:])),
        ("U", "R{0}:T{0}", sum(numbers)),
        ("V", "", "정상"),
    ):
        formula = (
            f"SUM({source.format(n)})" if source else f'IF(OR(A{n}="",B{n}=""),"확인필요","정상")'
        )
        style = 107 if col == "V" else 106 if col == "U" else 105
        kind = ' t="str"' if col == "V" or not row else ""
        result.append(
            f'<c r="{col}{n}" s="{style}"{kind}><f>IF(COUNTA(A{n}:Q{n})=0,"",{formula})</f>'
            f"<v>{count if row else ''}</v></c>"
        )
    return "".join(result)


@lru_cache(maxsize=LAST)
def blank_row(n):
    return input_row(n, [])


def write_inputs(xml, rows, end):
    xml = fill(xml, {"Y2": serial(end)}).replace("DATE(2000,", f"DATE({end.year},")
    lines = []
    for n in range(3, LAST + 1):
        data = input_row(n, rows[n - 3]) if n - 3 < len(rows) else blank_row(n)
        if n < 5:
            marker = f'<c r="X{n}"'
            xml = xml.replace(marker, data + marker, 1)
        else:
            lines.append(f'<row r="{n}" ht="21" customHeight="1">{data}</row>')
    return xml.replace("</sheetData>", "".join(lines) + "</sheetData>")


def verify(months, year):
    lines = []
    for month in range(1, 13):
        start = 4 + (month - 1) * 3
        for offset, label in enumerate(("조회 실적", "입력 합계", "차이")):
            n = start + offset
            cells = [
                f'<c r="A{n}" s="3"' + value(f"{month}월"),
                f'<c r="B{n}" s="3"' + value(label),
            ]
            for j, columns in enumerate(("D", "E", "FHJLN", "GIKMO", "P", "Q", "U")):
                col = "CDEFGHI"[j]
                total = months[month][j]
                if offset == 0:
                    cells.append(f'<c r="{col}{n}" s="3"' + value(total))
                    continue
                if offset == 1:
                    formula = "+".join(
                        f"SUMIFS({team}!{c}3:{c}3001,{team}!A3:A3001,"
                        f'"&gt;="&amp;DATE({year},{month},1),{team}!A3:A3001,'
                        f'"&lt;"&amp;DATE({year},{month + 1},1))'
                        for team in INPUTS
                        for c in columns
                    )
                else:
                    formula = f"{col}{start}-{col}{start + 1}"
                cells.append(
                    f'<c r="{col}{n}" s="3"><f>{formula}</f><v>{total if offset == 1 else 0}</v></c>'
                )
            lines.append(f'<row r="{n}">{"".join(cells)}</row>')
    return "".join(lines)


def preview_totals(groups, items, end):
    """Cache the headline figures for readers that don't recalculate Excel formulas."""
    values = defaultdict(dict)
    today, first = serial(end), serial(end.replace(day=1))
    grand = [0] * 5
    for i in range(len(TEAMS)):
        rows = groups[i]
        daily = sum(sum(r[3:]) for r in rows if r[0] == today)
        monthly = sum(sum(r[3:]) for r in rows if r[0] >= first)
        year = sum(sum(r[3:]) for r in rows)
        target = sum(p.target or 0 for p in items if p.team == i)
        youth = sum(sum(r[5:15]) for r in rows)
        totals = [daily, monthly, year, target, youth]
        for j, n in enumerate(totals):
            grand[j] += n
        for col, number in zip(
            "BCDEFG",
            (
                target,
                year,
                year / target if target else 0,
                monthly,
                daily,
                youth / year if year else 0,
            ),
            strict=True,
        ):
            values[2][f"{col}{12 + i}"] = number
        for col, team_col, n in zip(("O", "AA", "AM"), ("U", "AM", "BE"), totals[:3], strict=True):
            values[3][f"{col}{10 + i}"] = n
            values[9 + i][team_col + "9"] = n
    day, month, year, target, youth = grand
    values[2].update(
        A6=day,
        D6=month,
        G6=year,
        J6=target,
        M6=year / target if target else 0,
        P6=youth / year if year else 0,
    )
    values[3].update(O9=day, AA9=month, AM9=year)
    return values


def cache_totals(xml, totals):
    def cached(match):
        key = match[2]
        if key not in totals:
            return match[0]
        return f"{match[1]}<v>{totals.pop(key)}</v></c>"

    result = re.sub(r'(<c r="([A-Z]+\d+)"[^>]*><f[^>]*(?:/>|>[^<]*</f>))</c>', cached, xml)
    if totals:
        raise ValueError("실적 양식의 집계 셀을 확인하세요.")
    return result


def integrated(organization, start, end, records, plan):
    programs = {item.name: item for item in plan.programs}
    if len(programs) != len(plan.programs) or set(programs) != {r[1] for r in records}:
        raise HTTPException(409, "프로그램 목록이 변경됐습니다. 다시 조회해 주세요.")
    if len({name.casefold() for name in programs}) != len(programs):
        raise HTTPException(422, "Excel에서 대소문자만 다른 프로그램은 구분할 수 없습니다.")
    if start.year != end.year:
        raise HTTPException(422, "통합 실적은 같은 연도 안에서 조회해 주세요.")
    groups = defaultdict(list)
    months = defaultdict(lambda: [0] * 7)
    meta = {}
    for n, (name, item) in enumerate(programs.items(), 2):
        # The template's SUMIFS and VLOOKUP interpret these as operators.
        if any(c in name for c in "*?~") or name.startswith(("=", "<", ">")):
            raise HTTPException(
                422, "Excel 조건 기호가 있는 프로그램은 기본 Excel로 저장해 주세요."
            )
        for col, v in zip(
            "ABCDEFGM",
            (
                TEAMS[item.team],
                item.field.strip() or "시설 이용",
                item.project.strip() or "공간 이용",
                name,
                item.target,
                "Y",
                "Y",
                n * 10,
            ),
            strict=True,
        ):
            if v is not None:
                meta[col + str(n)] = v
    for day, name, note, *cross in records:
        groups[programs[name].team].append([serial(day), name, note, *cross])
        breakdown = [*cross[:2], sum(cross[2:12:2]), sum(cross[3:12:2]), *cross[12:], sum(cross)]
        for j, count in enumerate(breakdown):
            months[day.month][j] += count
    sizes = Counter(p.team for p in programs.values())
    if max(sizes.values()) > 80 or max(map(len, groups.values())) > LAST - 2:
        raise HTTPException(
            422, "팀별 프로그램 80개, 입력 2,999행 이내로 기간이나 담당 팀을 조정해 주세요."
        )
    previews = preview_totals(groups, programs.values(), end)
    stream = BytesIO()
    with ZipFile(LAYOUT) as template, ZipFile(stream, "w", ZIP_DEFLATED, compresslevel=3) as out:
        for path in template.namelist():
            raw = template.read(path)
            match = re.fullmatch(r"xl/worksheets/sheet(\d+)\.xml", path)
            if not match:
                out.writestr(path, raw)
                continue
            i = int(match[1])
            xml = raw.decode()
            if 4 <= i <= 8:
                xml = write_inputs(xml, groups[i - 4], end)
            elif i == 14:
                xml = fill(xml, meta)
            elif i == 15:
                xml = xml.replace("</sheetData>", verify(months, end.year) + "</sheetData>")
            elif i != 1:
                xml = fill(xml, {"B3": serial(end)})
                xml = cache_totals(xml, previews[i])
            if i in (1, 3):
                xml = xml.replace("<t>기관 ", "<t>" + text(organization) + " ", 1)
            if i == 1:
                xml = xml.replace(
                    "조회 기간에 실제 이용한 인원만", f"{start} ~ {end} 실제 이용 인원만"
                )
            out.writestr(path, xml)
    return Response(
        stream.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="integrated-{start}-{end}.xlsx"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
