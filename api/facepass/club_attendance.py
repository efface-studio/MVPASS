"""Independent club rolls. Recording a club activity never changes ordinary attendance."""

import re
import secrets
from datetime import date
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import Field, StrictBool, field_validator

from . import clubs, sheets
from .auth import Admin
from .clubs import Management, Trimmed
from .db import Scope, needed
from .members import Member
from .schema import Data
from .security import epoch

router = APIRouter(tags=["동아리 출석"])
WINDOW = 10 * 60
MAX_FAILURES = 5
STATUS = {"present": "출석", "late": "지각", "absent": "결석", "excused": "인정 결석"}


class Activity(Trimmed):
    day: date
    title: str = Field(min_length=1, max_length=50)

    @field_validator("day", mode="before")
    @classmethod
    def calendar_day(cls, raw):
        if not isinstance(raw, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", raw):
            raise ValueError("활동일을 확인해 주세요.")
        return raw


class Mark(Trimmed):
    user_id: UUID
    status: Literal["present", "late", "absent", "excused"] | None
    note: str = Field(default="", max_length=100)


class Sheet(Data):
    revision: int = Field(ge=1)
    marks: list[Mark] = Field(min_length=1, max_length=500)


class Window(Data):
    opened: StrictBool


class CodeInput(Data):
    code: str = Field(pattern=r"^[0-9]{4}$", repr=False)


def activity(m: Management, ref: UUID):
    return needed(
        m.ctx.conn.execute(
            """SELECT id,day,title,revision,CASE WHEN closes_at>%s THEN closes_at END AS closes_at
           FROM club_sessions WHERE org_id=%s AND site_id=%s AND club_id=%s AND id=%s FOR UPDATE""",
            (epoch(), *m.args, ref),
        ).fetchone()
    )


def new_activity(m: Management, data: Activity):
    ref = uuid4()
    if not m.club["active"]:
        raise HTTPException(409, "동아리 운영을 먼저 시작해 주세요.")
    if not m.ctx.conn.execute(
        """INSERT INTO club_sessions(org_id,site_id,club_id,id,day,title)
           VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
        (*m.args, ref, data.day, data.title),
    ).rowcount:
        raise HTTPException(409, "같은 날짜에 같은 이름의 활동이 있습니다.")
    count = m.ctx.conn.execute(
        """INSERT INTO club_attendance(org_id,site_id,club_id,session_id,user_id)
           SELECT m.org_id,m.site_id,m.club_id,%s,m.user_id FROM club_members m
           JOIN access_permissions p USING(org_id,site_id,user_id)
           JOIN users u ON (m.org_id,m.user_id)=(u.org_id,u.id)
           WHERE m.org_id=%s AND m.site_id=%s AND m.club_id=%s AND u.enabled AND p.enabled
             AND p.starts<=%s AND p.ends>%s""",
        (ref, *m.args, epoch(), epoch()),
    ).rowcount
    if count == 0:
        raise HTTPException(409, "가입한 동아리원이 있어야 출석부를 만들 수 있습니다.")
    m.ctx.audit("club.session_created", ref)
    return {"id": ref, "total": count}


def marks(m: Management, ref: UUID, data: Sheet):
    row = activity(m, ref)
    if data.revision != row["revision"]:
        raise HTTPException(409, "출석부가 변경됐습니다. 다시 불러온 뒤 수정해 주세요.")
    unique = {item.user_id for item in data.marks}
    if len(unique) != len(data.marks):
        raise HTTPException(422, "중복된 명단을 확인해 주세요.")
    now = epoch()
    for mark in data.marks:
        if not m.ctx.conn.execute(
            """UPDATE club_attendance SET status=%s,method=%s,checked_at=%s,note=%s
                WHERE org_id=%s AND site_id=%s AND club_id=%s AND session_id=%s AND user_id=%s""",
            (
                mark.status,
                "manager" if mark.status else None,
                now if mark.status else None,
                mark.note,
                *m.args,
                ref,
                mark.user_id,
            ),
        ).rowcount:
            raise HTTPException(422, "출석부에 없는 회원이 포함되어 있습니다.")
    m.ctx.conn.execute(
        """UPDATE club_sessions SET revision=revision+1
           WHERE org_id=%s AND site_id=%s AND club_id=%s AND id=%s""",
        (*m.args, ref),
    )
    m.ctx.audit("club.marked", ref)


def code_digest(ctx: Scope, code: str):
    return ctx.cfg.mac("club-check", ctx.org.bytes + ctx.site.bytes + code.encode())


def open_window(m: Management, ref: UUID, opened: bool):
    ctx = m.ctx
    if opened and not m.club["active"]:
        raise HTTPException(409, "동아리 운영을 먼저 시작해 주세요.")
    token, digest, until = None, None, None
    if opened:
        # Serialize issuance per site. Only a keyed digest is stored. Redisplay requires reissue.
        ctx.conn.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", ("club-code:" + str(ctx.site),)
        )
        now = epoch()
        ctx.conn.execute(
            """UPDATE club_sessions SET code_digest=NULL,closes_at=NULL
                WHERE org_id=%s AND site_id=%s AND closes_at<=%s""",
            (ctx.org, ctx.site, now),
        )
        for _ in range(30):
            token = f"{secrets.randbelow(10000):04d}"
            digest = code_digest(ctx, token)
            if not ctx.conn.execute(
                "SELECT 1 FROM club_sessions WHERE org_id=%s AND site_id=%s AND code_digest=%s",
                (ctx.org, ctx.site, digest),
            ).fetchone():
                break
        else:
            raise HTTPException(409, "다른 회차의 출석을 닫고 다시 시도해 주세요.")
        until = now + WINDOW
    needed(
        ctx.conn.execute(
            """UPDATE club_sessions SET code_digest=%s,closes_at=%s
           WHERE org_id=%s AND site_id=%s AND club_id=%s AND id=%s RETURNING id""",
            (digest, until, *m.args, ref),
        ).fetchone()
    )
    ctx.audit("club.check_opened" if opened else "club.check_closed", ref)
    return {"code": token, "closes_at": until}


def check_in(ctx: Scope, club: UUID, user: UUID, ref: UUID, code: str):
    """Return ordinary failures so rate limits commit in both web and signed kiosk transactions."""
    clubs.find_club(ctx, club, write=True)
    if not clubs.status(ctx, club, user)["role"]:
        raise HTTPException(403, "동아리원만 출석할 수 있습니다.")
    now = epoch()
    key = (ctx.org, ctx.site, user)
    ctx.conn.execute(
        """INSERT INTO club_check_limits(org_id,site_id,user_id,reset_at) VALUES(%s,%s,%s,%s)
           ON CONFLICT DO NOTHING""",
        (*key, now + WINDOW),
    )
    limits = ctx.conn.execute(
        """SELECT failures,reset_at FROM club_check_limits
           WHERE org_id=%s AND site_id=%s AND user_id=%s FOR UPDATE""",
        key,
    ).fetchone()
    attempts = limits["failures"] if limits["reset_at"] > now else 0
    if attempts >= MAX_FAILURES:
        return 429, "입력 횟수를 초과했습니다. 10분 뒤에 다시 시도해 주세요."
    args = (ctx.org, ctx.site, club, ref)
    entry = ctx.conn.execute(
        """SELECT a.status FROM club_sessions s JOIN club_attendance a
           ON (s.org_id,s.site_id,s.club_id,s.id)=(a.org_id,a.site_id,a.club_id,a.session_id)
           WHERE s.org_id=%s AND s.site_id=%s AND s.club_id=%s AND s.id=%s AND a.user_id=%s
             AND s.code_digest=%s AND s.closes_at>%s FOR UPDATE OF a,s""",
        (*args, user, code_digest(ctx, code), now),
    ).fetchone()
    if not entry:
        ctx.conn.execute(
            """UPDATE club_check_limits SET failures=%s,reset_at=%s
               WHERE org_id=%s AND site_id=%s AND user_id=%s""",
            (attempts + 1, now + WINDOW, *key),
        )
        return 422, "출석 코드가 맞지 않거나 출석 시간이 지났습니다."
    ctx.conn.execute(
        "DELETE FROM club_check_limits WHERE org_id=%s AND site_id=%s AND user_id=%s", key
    )
    if not entry["status"]:
        ctx.conn.execute(
            """UPDATE club_attendance SET status='present',method='self',checked_at=%s
               WHERE org_id=%s AND site_id=%s AND club_id=%s AND session_id=%s AND user_id=%s""",
            (now, *args, user),
        )
        ctx.conn.execute(
            """UPDATE club_sessions SET revision=revision+1
                WHERE org_id=%s AND site_id=%s AND club_id=%s AND id=%s""",
            args,
        )
        ctx.audit("club.checked", ref)
    return 200, entry["status"] or "present"


@router.post(clubs.MEMBER + "/{club_id}/sessions/{ref}/check")
def check(club_id: UUID, ref: UUID, data: CodeInput, ctx: Member = Depends(clubs.signed_member)):
    status, value = check_in(ctx, club_id, ctx.actor, ref, data.code)
    if status != 200:
        return JSONResponse({"detail": value}, status_code=status)
    return {"status": value}


def routes(prefix, guard):
    sub = APIRouter(prefix=prefix + "/{club_id}/manage/sessions", tags=["동아리 출석"])

    @sub.post("", status_code=201)
    def create(data: Activity, m: Management = Depends(guard)):
        return new_activity(m, data)

    @sub.get("/{ref}")
    def sheet(ref: UUID, m: Management = Depends(guard)):
        row = activity(m, ref)
        row["records"] = m.ctx.conn.execute(
            """SELECT a.user_id,u.name,a.status,a.method,a.checked_at,a.note FROM club_attendance a
               JOIN users u ON (u.org_id,u.id)=(a.org_id,a.user_id)
               WHERE a.org_id=%s AND a.site_id=%s AND a.club_id=%s AND a.session_id=%s
               ORDER BY u.name,a.user_id""",
            (*m.args, ref),
        ).fetchall()
        return row

    @sub.put("/{ref}", status_code=204)
    def save(ref: UUID, data: Sheet, m: Management = Depends(guard)):
        marks(m, ref, data)

    @sub.put("/{ref}/code")
    def toggle(ref: UUID, data: Window, m: Management = Depends(guard)):
        return open_window(m, ref, data.opened)

    @sub.delete("/{ref}", status_code=204)
    def remove(ref: UUID, revision: int, m: Management = Depends(guard)):
        row = activity(m, ref)
        if row["revision"] != revision:
            raise HTTPException(409, "출석부가 변경됐습니다. 다시 확인해 주세요.")
        m.ctx.conn.execute(
            "DELETE FROM club_sessions WHERE org_id=%s AND site_id=%s AND club_id=%s AND id=%s",
            (*m.args, ref),
        )
        m.ctx.audit("club.session_removed", ref)

    router.include_router(sub)


routes(clubs.ADMIN, clubs.staff_scope)
routes(clubs.MEMBER, clubs.delegate_scope)


def export_scope(m: Management) -> Admin:
    if not m.staff or not isinstance(m.ctx, Admin):
        raise HTTPException(403, "기관 관리자만 출석부를 내려받을 수 있습니다.")
    sheets.require(m.ctx)
    return m.ctx


@router.get(clubs.ADMIN + "/{club_id}/manage/sessions/{ref}/export.xlsx")
def attendance_file(ref: UUID, revision: int, m: Management = Depends(clubs.staff_scope)):
    ctx = export_scope(m)
    session = activity(m, ref)
    if session["revision"] != revision:
        raise HTTPException(409, "출석부가 변경됐습니다. 새로고침한 뒤 다시 내려받으세요.")
    entries = ctx.conn.execute(
        """SELECT u.name,u.employee_no,a.status,a.method,a.checked_at
           FROM club_attendance a JOIN users u ON (a.org_id,a.user_id)=(u.org_id,u.id)
           WHERE a.org_id=%s AND a.site_id=%s AND a.club_id=%s AND a.session_id=%s
           ORDER BY u.name,a.user_id LIMIT %s""",
        (*m.args, ref, sheets.FETCH_ROWS),
    ).fetchall()
    include_number = ctx.contract.has("people")
    fields = ["동아리", "활동일", "활동 이름", "회원 이름"]
    if include_number:
        fields.append("사용자 번호")
    fields += ["출석 상태", "확인 방법", "확인 시각 (한국 시간)"]
    rows = []
    for r in entries:
        method = "회원 입력" if r["method"] == "self" else "담당자" if r["checked_at"] else None
        rows.append(
            [
                m.club["name"],
                session["day"],
                session["title"],
                r["name"],
                *([r["employee_no"]] if include_number else []),
                STATUS.get(r["status"], "미확인"),
                method,
                sheets.local(r["checked_at"]),
            ]
        )
    result = sheets.spreadsheet("동아리 활동 출석부", "mvpass-club-attendance.xlsx", fields, rows)
    ctx.audit("excel.club_attendance", ref)
    return result


@router.get(clubs.ADMIN + "/{club_id}/manage/month.xlsx")
def monthly_file(
    month: str = Query(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"),
    m: Management = Depends(clubs.staff_scope),
):
    ctx = export_scope(m)
    try:
        first = date.fromisoformat(month + "-01")
    except ValueError as exc:
        raise HTTPException(422, "집계할 연월을 확인해 주세요.") from exc
    # Freeze both projections at one database snapshot, including the roster of
    # each past activity instead of joining against the club's current members.
    items = ctx.conn.execute(
        """SELECT s.day,s.title,u.name,u.employee_no,a.user_id,GROUPING(s.id) AS member,
                  count(a.user_id) AS total,count(*) FILTER(WHERE a.status='present') AS present,
                  count(*) FILTER(WHERE a.status='late') AS late,count(*) FILTER(WHERE a.status='absent') AS absent,
                  count(*) FILTER(WHERE a.status='excused') AS excused
           FROM club_sessions s LEFT JOIN club_attendance a ON
              (s.org_id,s.site_id,s.club_id,s.id)=(a.org_id,a.site_id,a.club_id,a.session_id)
           LEFT JOIN users u ON (a.org_id,a.user_id)=(u.org_id,u.id)
           WHERE s.org_id=%s AND s.site_id=%s AND s.club_id=%s
             AND s.day>=%s AND s.day<%s::date + interval '1 month'
           GROUP BY GROUPING SETS ((s.id,s.day,s.title),(a.user_id,u.name,u.employee_no))
           ORDER BY member,s.day,s.title,u.name,a.user_id LIMIT %s""",
        (*m.args, first, first, sheets.FETCH_ROWS),
    ).fetchall()
    sheets.check_limit(len(items))
    members = []
    sessions = []
    include_number = ctx.contract.has("people")
    for row in items:
        counts = [row[key] for key in STATUS]
        counts.append(row["total"] - sum(counts))
        base = [m.club["name"], month]
        if row["member"]:
            if row["user_id"] is not None:
                members.append(
                    [
                        *base,
                        row["name"],
                        *([row["employee_no"]] if include_number else []),
                        row["total"],
                        *counts,
                    ]
                )
        else:
            sessions.append([*base, row["day"], row["title"], row["total"], *counts])
    labels = [*STATUS.values(), "미확인"]
    base = ["동아리", "집계 월"]
    result = sheets.workbook(
        "mvpass-club-month.xlsx",
        [
            (
                "회원별 출석",
                [
                    *base,
                    "회원 이름",
                    *(["사용자 번호"] if include_number else []),
                    "활동 수",
                    *labels,
                ],
                members,
            ),
            ("활동별 출석", [*base, "활동일", "활동 이름", "명단 인원", *labels], sessions),
        ],
    )
    ctx.audit("excel.club_month", m.club["id"])
    return result
