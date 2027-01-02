"""Operator accounts are separate from institution administrators and members."""

import secrets
from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from psycopg.types.json import Jsonb
from pydantic import Field, field_validator

from . import sheets
from .auth import passwords, session_hash
from .db import needed
from .operations import Revision, verify_operator
from .platform_console import COOKIE, Operator, operator
from .schema import Code, Data

router = APIRouter(prefix="/v1/platform/operators", tags=["서비스 운영 계정"])
PAGE = 25
Status = Literal["active", "disabled", "invited", "expired"]
Op = Literal[
    "disable", "enable", "logout", "invite", "recover", "revoke", "promote", "demote", "review"
]
KST = ZoneInfo("Asia/Seoul")


class Identity(Data):
    current: str = Field(min_length=1, max_length=256, repr=False)
    verified: Literal[True]

    @field_validator("verified", mode="before")
    @classmethod
    def explicit_confirmation(cls, value: object) -> Literal[True]:
        if value is not True:
            raise ValueError("대상 계정을 확인해 주세요.")
        return True


class Invite(Identity):
    login: Code


class Change(Identity, Revision):
    action: Op
    review_due: date | None = None


def manager(ctx: Operator, request: Request, current: str):
    # Serialize opposite actions and re-check the actor after waiting. Revoking
    # a manager cannot leave an already queued grant authorized.
    ctx.conn.execute("SELECT pg_advisory_xact_lock(7714461)")
    actor = ctx.conn.execute(
        """SELECT account_manager FROM control.operators
           WHERE id=%s AND enabled AND NOT awaiting_activation FOR UPDATE""",
        (ctx.id,),
    ).fetchone()
    if (
        not actor
        or not ctx.conn.execute(
            """SELECT 1 FROM control.sessions WHERE operator_id=%s AND digest=%s
           AND expires_at>clock_timestamp()""",
            (ctx.id, session_hash(request.cookies[COOKIE])),
        ).fetchone()
    ):
        raise HTTPException(401, "운영자 계정으로 다시 로그인해 주세요.")
    if not actor["account_manager"]:
        raise HTTPException(403, "운영 계정 관리 권한이 필요합니다.")
    verify_operator(ctx, request, current)


@router.get("")
def directory(
    q: str = Query("", max_length=64, pattern=r"^[^\x00-\x1f\x7f]*$"),
    status: Status | None = None,
    role: Literal["manager", "staff"] | None = None,
    connected: bool | None = None,
    review: bool | None = None,
    sort: Literal["login", "role", "status", "sessions", "last_login", "review_due"] | None = None,
    descending: bool = False,
    picked: list[UUID] | None = Query(None, max_length=25),
    offset: int = Query(0, ge=0, le=10_000_000),
    excel: bool = False,
    ctx: Operator = Depends(operator),
):
    can_manage = ctx.conn.execute(
        "SELECT account_manager FROM control.operators WHERE id=%s AND enabled", (ctx.id,)
    ).fetchone()
    if not can_manage:
        raise HTTPException(401, "다시 로그인해 주세요.")
    if excel and not can_manage["account_manager"]:
        raise HTTPException(403, "운영 계정 내보내기 권한이 필요합니다.")
    if picked and not excel:
        raise HTTPException(422, "선택 항목은 Excel 저장 시에만 지정할 수 있습니다.")
    order = "self DESC,lower(login)"
    if sort:
        column = {
            "login": "lower(login)",
            "role": "role",
            "status": "status",
            "sessions": "sessions",
            "last_login": "last_login",
            "review_due": "review_due",
        }[sort]
        order = column + (" DESC" if descending else " ASC") + " NULLS LAST"
    params = dict(
        q=q.strip().lower(),
        picked=picked,
        status=status,
        role=role,
        connected=connected,
        review=review,
        me=ctx.id,
        limit=sheets.FETCH_ROWS if excel else PAGE,
        offset=0 if excel else offset,
    )
    sql = (
        """WITH team AS (
        SELECT o.id,o.login,o.id=%(me)s AS self,o.revision,o.review_due,o.reviewed_at,
           coalesce(o.review_due<=(now() AT TIME ZONE 'Asia/Seoul')::date,false) AS due,
           CASE WHEN o.account_manager THEN 'manager' ELSE 'staff' END AS role,
           CASE WHEN NOT o.enabled THEN 'disabled'
                WHEN NOT o.awaiting_activation THEN 'active'
                WHEN h.expires_at>now() THEN 'invited' ELSE 'expired' END AS status,
           CASE WHEN h.expires_at>now() THEN h.expires_at END AS handoff_until,
           (SELECT count(*) FROM control.sessions s WHERE s.operator_id=o.id
               AND s.expires_at>now()) AS sessions,
           (SELECT max(created_at) FROM control.changes c
               WHERE c.operator_id=o.id AND c.action='login') AS last_login
        FROM control.operators o LEFT JOIN control.team_handoffs h ON h.target=o.id
        WHERE strpos(lower(o.login),%(q)s)>0
    ) SELECT *,count(*) OVER() AS total FROM team
      WHERE (%(role)s::text IS NULL OR role=%(role)s)
        AND (%(status)s::text IS NULL OR status=%(status)s)
        AND (%(connected)s::bool IS NULL OR (sessions>0)=%(connected)s)
        AND (%(review)s::bool IS NULL OR due=%(review)s)
        AND (%(picked)s::uuid[] IS NULL OR id=ANY(%(picked)s))
      ORDER BY """
        + order
        + ",id LIMIT %(limit)s OFFSET %(offset)s"
    )
    rows = ctx.conn.execute(sql, params).fetchall()
    if excel:
        if picked and len(rows) != len(picked):
            raise HTTPException(409, "선택한 운영자가 변경되었습니다. 목록을 다시 확인해 주세요.")
        return sheets.operator_file(ctx, "operators", rows)
    total = rows[0]["total"] if rows else 0
    if not rows and offset:
        first = ctx.conn.execute(sql, dict(params, offset=0, limit=1)).fetchone()
        total = first["total"] if first else 0
    for row in rows:
        del row["total"]
    return dict(items=rows, total=total, can_manage=can_manage["account_manager"])


def record(ctx: Operator, row: dict, action: str):
    ctx.conn.execute(
        """INSERT INTO control.changes(operator_id,action,snapshot) VALUES(%s,%s,%s)""",
        (
            ctx.id,
            "operator.team_" + action,
            Jsonb({"target_id": str(row["id"]), "staff_login": row["login"]}),
        ),
    )


def issue(ctx: Operator, row: dict, action: str):
    token = secrets.token_urlsafe(24)
    ctx.conn.execute("DELETE FROM control.team_handoffs WHERE target=%s", (row["id"],))
    result = ctx.conn.execute(
        """INSERT INTO control.team_handoffs(target,issuer,digest,expires_at)
           VALUES(%s,%s,%s,clock_timestamp()+interval '15 minutes') RETURNING expires_at""",
        (row["id"], ctx.id, session_hash(token)),
    ).fetchone()
    record(ctx, row, action)
    return {
        "id": row["id"],
        "login": row["login"],
        "code": token,
        "expires_at": result["expires_at"],
    }


@router.post("", status_code=201)
def invite(data: Invite, request: Request, ctx: Operator = Depends(operator)):
    manager(ctx, request, data.current)
    if ctx.conn.execute(
        "SELECT 1 FROM control.operators WHERE lower(login)=lower(%s)", (data.login,)
    ).fetchone():
        raise HTTPException(409, "이미 사용 중인 운영자 아이디입니다.")
    row = ctx.conn.execute(
        """INSERT INTO control.operators(login,password_hash,awaiting_activation)
           VALUES(%s,%s,true) ON CONFLICT(login) DO NOTHING RETURNING id,login""",
        (data.login, passwords.hash(secrets.token_urlsafe(40))),
    ).fetchone()
    if not row:
        raise HTTPException(409, "이미 사용 중인 운영자 아이디입니다.")
    return issue(ctx, row, "invite")


@router.put("/{target}")
def change(target: UUID, data: Change, request: Request, ctx: Operator = Depends(operator)):
    manager(ctx, request, data.current)
    if target == ctx.id:
        raise HTTPException(403, "본인 계정은 내 계정에서 관리하세요.")
    row = needed(
        ctx.conn.execute(
            """SELECT id,login,revision,account_manager,enabled,awaiting_activation
            FROM control.operators WHERE id=%s FOR UPDATE""",
            (target,),
        ).fetchone()
    )
    action = data.action
    if data.revision != row["revision"]:
        raise HTTPException(409, "계정 상태가 바뀌었습니다. 최신 목록에서 다시 확인하세요.")
    if action != "review" and data.review_due is not None:
        raise HTTPException(422, "재검토 날짜는 권한 검토에서만 지정할 수 있습니다.")
    if not row["enabled"] and action != "enable":
        raise HTTPException(409, "중지된 계정입니다. 상태를 확인해 주세요.")
    if action == "enable" and row["enabled"]:
        raise HTTPException(409, "이미 사용 중인 계정입니다.")
    if action in ("invite", "recover"):
        if row["account_manager"]:
            raise HTTPException(403, "계정 관리자의 복구는 서버 담당자에게 요청하세요.")
        if row["awaiting_activation"] != (action == "invite"):
            raise HTTPException(409, "가입 상태를 다시 확인해 주세요.")
    if action in ("promote", "demote"):
        if row["awaiting_activation"] or row["account_manager"] == (action == "promote"):
            raise HTTPException(409, "현재 계정에 적용할 수 없는 권한 변경입니다.")
    if action == "review":
        today = datetime.now(KST).date()
        if data.review_due is not None and not today < data.review_due <= today + timedelta(
            days=3650
        ):
            raise HTTPException(422, "다음 검토일을 내일부터 10년 이내로 지정해 주세요.")
        ctx.conn.execute(
            """UPDATE control.operators SET reviewed_at=now(),review_due=%s WHERE id=%s""",
            (data.review_due, target),
        )
    if action == "revoke":
        if not ctx.conn.execute(
            "DELETE FROM control.team_handoffs WHERE target=%s AND expires_at>now()", (target,)
        ).rowcount:
            raise HTTPException(409, "회수할 코드가 없습니다.")
    if action == "logout":
        ctx.conn.execute("DELETE FROM control.sessions WHERE operator_id=%s", (target,))
    if action in ("promote", "demote", "enable", "disable"):
        # The active issuer is a distinct manager. Never modify one's own
        # status, even when two managers concurrently act on each other.
        if action in ("enable", "disable"):
            ctx.conn.execute(
                "UPDATE control.operators SET enabled=%s WHERE id=%s", (action == "enable", target)
            )
        else:
            ctx.conn.execute(
                "UPDATE control.operators SET account_manager=%s WHERE id=%s",
                (action == "promote", target),
            )
    else:
        ctx.conn.execute("UPDATE control.operators SET revision=revision+1 WHERE id=%s", (target,))
    if action in ("invite", "recover"):
        return issue(ctx, row, action)
    record(ctx, row, action)
    return {"id": target, "action": action}
