"""Management endpoints shared by staff and explicitly appointed club managers."""

from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query

from . import clubs, sheets
from .auth import Admin
from .clubs import Definition, Introduction, Management, Post, Review
from .db import needed
from .member_access import ACTIVE
from .schema import Code, Data
from .security import epoch

router = APIRouter(tags=["동아리 운영"])


class Assignment(Data):
    login: Code


@router.post(clubs.ADMIN + "/{club_id}/managers", status_code=201)
def appoint(data: Assignment, m: Management = Depends(clubs.staff_scope)):
    account = needed(
        m.ctx.conn.execute(
            "SELECT m.user_id FROM web_members m "
            + ACTIVE
            + " AND m.site_id=%(site)s AND m.login=%(login)s FOR SHARE OF p,u,m",
            {"org": m.ctx.org, "site": m.ctx.site, "login": data.login.lower(), "now": epoch()},
        ).fetchone()
    )
    if not m.ctx.conn.execute(
        """INSERT INTO club_managers(org_id,site_id,club_id,user_id,assigned_at)
        VALUES(%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
        (*m.args, account["user_id"], epoch()),
    ).rowcount:
        raise HTTPException(409, "이미 지정된 담당자입니다.")
    m.ctx.audit("club.manager_added", account["user_id"])
    return {"assigned": True}


@router.delete(clubs.ADMIN + "/{club_id}/managers/{user_id}", status_code=204)
def unassign(user_id: UUID, m: Management = Depends(clubs.staff_scope)):
    needed(
        m.ctx.conn.execute(
            """DELETE FROM club_managers WHERE org_id=%s AND site_id=%s AND club_id=%s AND user_id=%s
            RETURNING user_id""",
            (*m.args, user_id),
        ).fetchone()
    )
    m.ctx.audit("club.manager_removed", user_id)


def check_revision(m: Management, revision: int):
    if revision != m.club["revision"]:
        raise HTTPException(409, "동아리 정보가 변경됐습니다. 새로고침 후 다시 시도해 주세요.")


@router.put(clubs.ADMIN + "/{club_id}", status_code=204)
def edit(data: Definition, revision: int, m: Management = Depends(clubs.staff_scope)):
    check_revision(m, revision)
    m.ctx.conn.execute(
        """UPDATE clubs SET name=%s,field=%s,summary=%s,description=%s,meeting_info=%s,target=%s,
           recruiting=%s, active=%s,sort_order=%s,revision=revision+1
           WHERE org_id=%s AND site_id=%s AND id=%s""",
        (
            data.name,
            data.field,
            data.summary,
            data.description,
            data.meeting_info,
            data.target,
            data.active and data.recruiting,
            data.active,
            data.sort_order,
            *m.args,
        ),
    )
    if not data.active:
        m.ctx.conn.execute(
            """UPDATE club_sessions SET code_digest=NULL,closes_at=NULL,revision=revision+1
             WHERE org_id=%s AND site_id=%s AND club_id=%s AND closes_at IS NOT NULL""",
            m.args,
        )
    m.ctx.audit("club.updated", m.club["id"])


@router.put(clubs.MEMBER + "/{club_id}/intro", status_code=204)
def change_intro(data: Introduction, revision: int, m: Management = Depends(clubs.delegate_scope)):
    check_revision(m, revision)
    m.ctx.conn.execute(
        """UPDATE clubs SET summary=%s,description=%s,meeting_info=%s,target=%s,
           recruiting=%s,revision=revision+1 WHERE org_id=%s AND site_id=%s AND id=%s""",
        (data.summary, data.description, data.meeting_info, data.target, data.recruiting, *m.args),
    )
    m.ctx.audit("club.updated", m.club["id"])


def management(m: Management, offset: int, post_offset: int):
    ctx = m.ctx
    result = {
        "club": m.club,
        "members": clubs.roster(ctx, m.club["id"]),
        "applications": ctx.conn.execute(
            """SELECT a.id,u.name,a.motivation,a.state,a.reason,a.submitted_at,a.decided_at
            FROM club_applications a JOIN users u ON (u.org_id,u.id)=(a.org_id,a.user_id)
            WHERE a.org_id=%s AND a.site_id=%s AND a.club_id=%s
            ORDER BY (a.state='pending') DESC,a.submitted_at DESC,a.id DESC LIMIT 50 OFFSET %s""",
            (*m.args, offset),
        ).fetchall(),
        "posts": clubs.posts(ctx, m.club["id"], post_offset),
        "sessions": ctx.conn.execute(
            """SELECT s.id,s.day,s.title,s.revision,CASE WHEN s.closes_at>%s THEN s.closes_at END AS closes_at,
                   count(a.user_id) AS total,count(*) FILTER(WHERE a.status='present') AS present,
                   count(*) FILTER(WHERE a.status='late') AS late,
                   count(*) FILTER(WHERE a.status='absent') AS absent,
                   count(*) FILTER(WHERE a.status='excused') AS excused
               FROM club_sessions s LEFT JOIN club_attendance a ON
               (s.org_id,s.site_id,s.club_id,s.id)=(a.org_id,a.site_id,a.club_id,a.session_id)
               WHERE s.org_id=%s AND s.site_id=%s AND s.club_id=%s
               GROUP BY s.org_id,s.site_id,s.club_id,s.id ORDER BY s.day DESC,s.title,s.id""",
            (epoch(), *m.args),
        ).fetchall(),
        "stats": ctx.conn.execute(
            """SELECT a.user_id,u.name,count(*) AS total,
               count(*) FILTER(WHERE status='present') AS present,
               count(*) FILTER(WHERE status='late') AS late,
               count(*) FILTER(WHERE status='absent') AS absent,
               count(*) FILTER(WHERE status='excused') AS excused
               FROM club_attendance a JOIN users u ON (u.org_id,u.id)=(a.org_id,a.user_id)
               WHERE a.org_id=%s AND a.site_id=%s AND a.club_id=%s
               GROUP BY a.user_id,u.name ORDER BY u.name,a.user_id""",
            m.args,
        ).fetchall(),
    }
    if m.staff:
        result["managers"] = ctx.conn.execute(
            """SELECT a.user_id,u.name,a.assigned_at FROM club_managers a
             JOIN users u ON (u.org_id,u.id)=(a.org_id,a.user_id)
             WHERE a.org_id=%s AND a.site_id=%s AND a.club_id=%s
             ORDER BY a.assigned_at,a.user_id""",
            m.args,
        ).fetchall()
    return result


def review(m: Management, request_id: UUID, data: Review):
    result = m.ctx.conn.execute(
        """UPDATE club_applications SET state=%s,reason=%s,decided_at=%s
        WHERE org_id=%s AND site_id=%s AND club_id=%s AND id=%s AND state='pending'
          AND (%s OR user_id<>%s) RETURNING user_id""",
        (data.decision, data.reason, epoch(), *m.args, request_id, m.staff, m.ctx.actor),
    ).fetchone()
    if not result:
        raise HTTPException(409, "이미 처리된 신청이거나 심사할 수 없는 신청입니다.")
    if data.decision == "approved":
        if not m.club["active"]:
            raise HTTPException(409, "운영 중인 동아리에서만 승인할 수 있습니다.")
        needed(
            m.ctx.conn.execute(
                "SELECT 1 FROM web_members m "
                + ACTIVE
                + " AND m.site_id=%(site)s AND m.user_id=%(user)s FOR SHARE OF m,u,p",
                {"org": m.ctx.org, "site": m.ctx.site, "user": result["user_id"], "now": epoch()},
            ).fetchone()
        )
        m.ctx.conn.execute(
            """INSERT INTO club_members(org_id,site_id,club_id,user_id,role,joined_at)
             VALUES(%s,%s,%s,%s,'member',%s)""",
            (*m.args, result["user_id"], epoch()),
        )
    m.ctx.audit("club." + data.decision, request_id)


def update_role(m: Management, user: UUID, role: Literal["member", "leader", "remove"]):
    if role == "remove":
        sql = "DELETE FROM club_members"
        args = ()
    else:
        sql = "UPDATE club_members SET role=%s"
        args = (role,)
    needed(
        m.ctx.conn.execute(
            sql + " WHERE org_id=%s AND site_id=%s AND club_id=%s AND user_id=%s RETURNING user_id",
            (*args, *m.args, user),
        ).fetchone()
    )
    m.ctx.audit("club.member_removed" if role == "remove" else "club.role_changed", user)


@router.get(clubs.ADMIN + "/{club_id}/manage/directory.xlsx")
def directory_file(view: Literal["members", "reviews"], m: Management = Depends(clubs.staff_scope)):
    ctx = m.ctx
    if not m.staff or not isinstance(ctx, Admin):
        raise HTTPException(403, "기관 관리자만 명단을 내려받을 수 있습니다.")
    sheets.require(ctx)
    # Never project applications' free-text motivation or review reason into a workbook.
    if view == "reviews":
        title = "동아리 가입 심사"
        records = ctx.conn.execute(
            """SELECT u.name,u.employee_no,a.state,a.submitted_at,a.decided_at
               FROM club_applications a JOIN users u ON (u.org_id,u.id)=(a.org_id,a.user_id)
               WHERE a.org_id=%s AND a.site_id=%s AND a.club_id=%s
               ORDER BY (a.state='pending') DESC,a.submitted_at DESC,a.id DESC LIMIT %s""",
            (*m.args, sheets.FETCH_ROWS),
        ).fetchall()
    else:
        title = "동아리원 명단"
        records = ctx.conn.execute(
            """SELECT u.name,u.employee_no,m.role,m.joined_at FROM club_members m
               JOIN users u ON (u.org_id,u.id)=(m.org_id,m.user_id)
               WHERE m.org_id=%s AND m.site_id=%s AND m.club_id=%s
               ORDER BY m.role,u.name,m.joined_at,m.user_id LIMIT %s""",
            (*m.args, sheets.FETCH_ROWS),
        ).fetchall()
    sheets.check_limit(len(records))
    include_number = ctx.contract.has("people")
    fields = ["동아리", "회원 이름"]
    if include_number:
        fields.append("사용자 번호")
    fields += (
        ["심사 상태", "신청 시각 (한국 시간)", "처리 시각 (한국 시간)"]
        if view == "reviews"
        else ["역할", "가입 시각 (한국 시간)"]
    )
    decisions = {
        "pending": "심사 중",
        "approved": "승인",
        "rejected": "반려",
        "cancelled": "신청 취소",
    }
    rows = []
    for record in records:
        row = [m.club["name"], record["name"]]
        if include_number:
            row.append(record["employee_no"])
        if view == "reviews":
            row += [
                decisions[record["state"]],
                sheets.local(record["submitted_at"]),
                sheets.local(record["decided_at"]),
            ]
        else:
            row += [
                "회장" if record["role"] == "leader" else "회원",
                sheets.local(record["joined_at"]),
            ]
        rows.append(row)
    result = sheets.spreadsheet(title, f"mvpass-club-{view}.xlsx", fields, rows)
    ctx.audit("excel.club_" + view, m.club["id"])
    return result


def routes(prefix, guard):
    sub = APIRouter(prefix=prefix + "/{club_id}/manage", tags=["동아리 운영"])

    @sub.get("")
    def overview(
        offset: int = Query(0, ge=0),
        post_offset: int = Query(0, ge=0),
        m: Management = Depends(guard),
    ):
        return management(m, offset, post_offset)

    @sub.post("/applications/{request_id}", status_code=204)
    def decide(request_id: UUID, data: Review, m: Management = Depends(guard)):
        review(m, request_id, data)

    @sub.put("/roster/{user}/{role}", status_code=204)
    def role(
        user: UUID, role: Literal["member", "leader", "remove"], m: Management = Depends(guard)
    ):
        update_role(m, user, role)

    @sub.post("/posts", status_code=201)
    def publish(data: Post, m: Management = Depends(guard)):
        ref = uuid4()
        m.ctx.conn.execute(
            """INSERT INTO club_posts(org_id,site_id,club_id,id,kind,title,body,published_at)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""",
            (*m.args, ref, data.kind, data.title, data.body, epoch()),
        )
        m.ctx.audit("club.post_created", ref)
        return {"id": ref}

    @sub.put("/posts/{post_id}", status_code=204)
    def change(post_id: UUID, revision: int, data: Post, m: Management = Depends(guard)):
        needed(
            m.ctx.conn.execute(
                """UPDATE club_posts SET kind=%s,title=%s,body=%s,revision=revision+1
               WHERE org_id=%s AND site_id=%s AND club_id=%s AND id=%s AND revision=%s RETURNING id""",
                (data.kind, data.title, data.body, *m.args, post_id, revision),
            ).fetchone()
        )
        m.ctx.audit("club.post_updated", post_id)

    @sub.delete("/posts/{post_id}", status_code=204)
    def remove(post_id: UUID, revision: int, m: Management = Depends(guard)):
        needed(
            m.ctx.conn.execute(
                """DELETE FROM club_posts WHERE org_id=%s AND site_id=%s AND club_id=%s
                AND id=%s AND revision=%s RETURNING id""",
                (*m.args, post_id, revision),
            ).fetchone()
        )
        m.ctx.audit("club.post_removed", post_id)

    router.include_router(sub)


routes(clubs.ADMIN, clubs.staff_scope)
routes(clubs.MEMBER, clubs.delegate_scope)
