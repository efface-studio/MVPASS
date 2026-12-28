"""Site-local clubs. The member and native flows use identical joining and roster rules."""

from dataclasses import dataclass
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import ConfigDict, Field, StrictBool, StringConstraints

from . import sheets
from .auth import Admin, admin
from .db import Scope, bind, needed
from .members import Member, member
from .schema import Data
from .security import epoch

router = APIRouter(tags=["동아리"])
ADMIN = "/v1/admin/clubs/{site_id}"
MEMBER = "/v1/member/clubs"


class Trimmed(Data):
    model_config = ConfigDict(str_strip_whitespace=True)


class Introduction(Trimmed):
    summary: str = Field(min_length=1, max_length=120)
    description: str = Field(min_length=1, max_length=5000)
    meeting_info: str = Field(min_length=1, max_length=200)
    target: str = Field(default="", max_length=100)
    recruiting: StrictBool


class Definition(Introduction):
    name: Annotated[
        str, StringConstraints(min_length=2, max_length=40, pattern=r"^[^\x00-\x1f\x7f]+$")
    ]
    field: str = Field(min_length=1, max_length=40)
    active: StrictBool
    sort_order: int = Field(default=0, ge=0, le=99999, strict=True)


class Join(Trimmed):
    motivation: str = Field(min_length=10, max_length=500)
    consent: Literal["club-join-v1"]


class Review(Trimmed):
    decision: Literal["approved", "rejected"]
    reason: str = Field(default="", max_length=300)


class Post(Trimmed):
    kind: Literal["notice", "schedule", "activity"]
    title: str = Field(min_length=2, max_length=100)
    body: str = Field(min_length=2, max_length=2000)


def site_admin(site_id: UUID, ctx: Admin = Depends(admin)) -> Admin:
    ctx.contract.require("clubs", "member")
    if ctx.role not in ("owner", "manager"):
        raise HTTPException(403, "동아리 관리 권한이 없습니다.")
    ctx.allow_site(site_id)
    if not ctx.workplace(site_id)["enabled"]:
        raise HTTPException(409, "운영 중인 사업장을 선택해 주세요.")
    bind(ctx.conn, ctx.org, site_id)
    ctx.site = site_id
    return ctx


def signed_member(ctx: Member = Depends(member)) -> Member:
    ctx.contract.require("clubs", "member")
    return ctx


def catalog(ctx: Scope, user: UUID | None, *, offset=0, size=100, search="", group="all"):
    # Counts are site-scoped even for the organization owner. No other member IDs leave this query.
    return ctx.conn.execute(
        """SELECT c.id,c.name,c.field,c.summary,c.meeting_info,c.target,c.recruiting,c.active,
                  c.sort_order,c.revision,
             (SELECT count(*) FROM club_members m WHERE (m.org_id,m.site_id,m.club_id)=(c.org_id,c.site_id,c.id)) AS member_count,
             (SELECT count(*) FROM club_applications a WHERE (a.org_id,a.site_id,a.club_id)=(c.org_id,c.site_id,c.id)
                 AND a.state='pending' AND (%(user)s::uuid IS NULL OR a.user_id=%(user)s)) AS pending,
             (SELECT m.role FROM club_members m WHERE (m.org_id,m.site_id,m.club_id)=(c.org_id,c.site_id,c.id)
                 AND m.user_id=%(user)s) AS role,
             EXISTS(SELECT 1 FROM club_managers m WHERE (m.org_id,m.site_id,m.club_id)=(c.org_id,c.site_id,c.id)
                 AND m.user_id=%(user)s) AS manages
           FROM clubs c WHERE org_id=%(org)s AND site_id=%(site)s AND (active OR %(user)s::uuid IS NULL)
             AND (%(search)s='' OR strpos(lower(concat_ws(' ',c.name,c.field,c.summary)),lower(%(search)s))>0)
             AND (%(filter)s='all' OR (%(filter)s='recruiting' AND c.recruiting)
                  OR (%(filter)s='joined' AND EXISTS(
                      SELECT 1 FROM club_members m WHERE (m.org_id,m.site_id,m.club_id)=(c.org_id,c.site_id,c.id)
                        AND m.user_id=%(user)s)))
           ORDER BY sort_order,name,c.id LIMIT %(size)s OFFSET %(offset)s""",
        {
            "org": ctx.org,
            "site": ctx.site,
            "user": user,
            "size": size,
            "offset": offset,
            "search": search.strip(),
            "filter": group,
        },
    ).fetchall()


def find_club(ctx: Scope, club: UUID, *, include_inactive=False, write=False):
    ctx.contract.require("clubs", "member")
    sql = """SELECT id,name,field,summary,description,meeting_info,target,recruiting,active,sort_order,revision
        FROM clubs WHERE org_id=%s AND site_id=%s AND id=%s AND (active OR %s)"""
    return needed(
        ctx.conn.execute(
            sql + (" FOR UPDATE" if write else " FOR SHARE"),
            (ctx.org, ctx.site, club, include_inactive),
        ).fetchone()
    )


def status(ctx: Scope, club: UUID, user: UUID):
    return ctx.conn.execute(
        """SELECT (SELECT role FROM club_members WHERE org_id=%s AND site_id=%s AND club_id=%s AND user_id=%s) AS role,
            EXISTS (SELECT 1 FROM club_managers WHERE org_id=%s AND site_id=%s AND club_id=%s AND user_id=%s) AS manages""",
        (ctx.org, ctx.site, club, user) * 2,
    ).fetchone()


def applications(ctx: Scope, club: UUID, user: UUID):
    return ctx.conn.execute(
        """SELECT id,state,reason,submitted_at,decided_at FROM club_applications
           WHERE org_id=%s AND site_id=%s AND club_id=%s AND user_id=%s
           ORDER BY (state='pending') DESC, submitted_at DESC, id DESC LIMIT 20""",
        (ctx.org, ctx.site, club, user),
    ).fetchall()


def join(ctx: Scope, club: UUID, user: UUID, data: Join):
    row = find_club(ctx, club, write=True)
    if not row["recruiting"]:
        raise HTTPException(409, "지금은 가입 신청을 받지 않습니다.")
    if status(ctx, club, user)["role"]:
        raise HTTPException(409, "이미 가입한 동아리입니다.")
    rid = uuid4()
    if not ctx.conn.execute(
        """INSERT INTO club_applications(org_id,site_id,club_id,id,user_id,motivation,submitted_at)
        VALUES(%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
        (ctx.org, ctx.site, club, rid, user, data.motivation, epoch()),
    ).rowcount:
        raise HTTPException(409, "이미 검토 중인 신청이 있습니다.")
    ctx.audit("club.applied", rid)
    return {"id": rid}


def roster(ctx: Scope, club: UUID):
    return ctx.conn.execute(
        """SELECT m.user_id,u.name,m.role,m.joined_at FROM club_members m JOIN users u
              ON (u.org_id,u.id)=(m.org_id,m.user_id)
            WHERE m.org_id=%s AND m.site_id=%s AND m.club_id=%s
            ORDER BY m.role,u.name,m.joined_at,m.user_id""",
        (ctx.org, ctx.site, club),
    ).fetchall()


def posts(ctx: Scope, club: UUID, offset=0, size=20):
    return ctx.conn.execute(
        """SELECT id,kind,title,body,published_at,revision FROM club_posts
            WHERE org_id=%s AND site_id=%s AND club_id=%s ORDER BY published_at DESC,id DESC
            LIMIT %s OFFSET %s""",
        (ctx.org, ctx.site, club, size, offset),
    ).fetchall()


def mask(name: str):
    if len(name) < 2:
        return "•"
    return name[0] + "•" * max(1, len(name) - 2) + (name[-1] if len(name) > 2 else "")


@router.get(ADMIN)
def list_admin(
    offset: int = Query(0, ge=0), ctx: Admin = Depends(site_admin), *, excel: bool = False
):
    if not excel:
        return catalog(ctx, None, offset=offset)
    sheets.require(ctx)
    return sheets.admin_file(ctx, "clubs", ctx.site, catalog(ctx, None, size=sheets.FETCH_ROWS))


@router.post(ADMIN, status_code=201)
def create(data: Definition, ctx: Admin = Depends(site_admin)):
    club = uuid4()
    if not ctx.conn.execute(
        """INSERT INTO clubs(org_id,site_id,id,name,field,summary,description,meeting_info,target,
                    recruiting,active,sort_order) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
             ON CONFLICT DO NOTHING""",
        (
            ctx.org,
            ctx.site,
            club,
            data.name,
            data.field,
            data.summary,
            data.description,
            data.meeting_info,
            data.target,
            data.recruiting and data.active,
            data.active,
            data.sort_order,
        ),
    ).rowcount:
        raise HTTPException(409, "이 사업장에 같은 이름의 동아리가 있습니다.")
    ctx.audit("club.created", club)
    return {"id": club}


@router.get(MEMBER)
def list_for_member(
    offset: int = Query(0, ge=0),
    group: Literal["all", "joined", "recruiting"] = "all",
    search: str = Query("", max_length=80),
    ctx: Member = Depends(signed_member),
):
    return catalog(ctx, ctx.actor, offset=offset, search=search, group=group)


@router.get(MEMBER + "/{club_id}")
def details(club_id: UUID, offset: int = Query(0, ge=0), ctx: Member = Depends(signed_member)):
    info = find_club(ctx, club_id)
    access = status(ctx, club_id, ctx.actor)
    output = {"club": info, **access, "applications": applications(ctx, club_id, ctx.actor)}
    if access["role"]:
        output["members"] = [
            {"name": mask(m["name"]), "role": m["role"]} for m in roster(ctx, club_id)
        ]
        output["posts"] = posts(ctx, club_id, offset)
        output["attendance"] = my_sessions(ctx, club_id, ctx.actor)
    return output


def my_sessions(ctx: Scope, club: UUID, user: UUID):
    return ctx.conn.execute(
        """SELECT s.id,s.day,s.title,r.status,r.method,r.checked_at,
                CASE WHEN s.closes_at>%s THEN s.closes_at END AS closes_at
           FROM club_sessions s JOIN club_attendance r
           ON (r.org_id,r.site_id,r.club_id,r.session_id)=(s.org_id,s.site_id,s.club_id,s.id)
           WHERE s.org_id=%s AND s.site_id=%s AND s.club_id=%s AND r.user_id=%s
           ORDER BY (s.closes_at>%s) DESC NULLS LAST,s.day DESC,s.id DESC""",
        (epoch(), ctx.org, ctx.site, club, user, epoch()),
    ).fetchall()


@router.post(MEMBER + "/{club_id}/join", status_code=201)
def apply(club_id: UUID, data: Join, ctx: Member = Depends(signed_member)):
    return join(ctx, club_id, ctx.actor, data)


@router.delete(MEMBER + "/{club_id}/applications/{request_id}", status_code=204)
def cancel(club_id: UUID, request_id: UUID, ctx: Member = Depends(signed_member)):
    find_club(ctx, club_id, include_inactive=True, write=True)
    needed(
        ctx.conn.execute(
            """UPDATE club_applications SET state='cancelled',decided_at=%s WHERE
           org_id=%s AND site_id=%s AND club_id=%s AND id=%s AND user_id=%s AND state='pending'
           RETURNING id""",
            (epoch(), ctx.org, ctx.site, club_id, request_id, ctx.actor),
        ).fetchone()
    )
    ctx.audit("club.cancelled", request_id)


@router.delete(MEMBER + "/{club_id}/membership", status_code=204)
def leave(club_id: UUID, ctx: Member = Depends(signed_member)):
    find_club(ctx, club_id, include_inactive=True, write=True)
    needed(
        ctx.conn.execute(
            """DELETE FROM club_members WHERE org_id=%s AND site_id=%s AND club_id=%s AND user_id=%s
             RETURNING user_id""",
            (ctx.org, ctx.site, club_id, ctx.actor),
        ).fetchone()
    )
    ctx.audit("club.left", club_id)


@dataclass
class Management:
    ctx: Scope
    club: dict
    staff: bool

    @property
    def args(self):
        return (self.ctx.org, self.ctx.site, self.club["id"])


def staff_scope(club_id: UUID, ctx: Admin = Depends(site_admin)) -> Management:
    return Management(ctx, find_club(ctx, club_id, include_inactive=True, write=True), True)


def delegate_scope(club_id: UUID, ctx: Member = Depends(signed_member)) -> Management:
    club = find_club(ctx, club_id, write=True)
    if not status(ctx, club_id, ctx.actor)["manages"]:
        raise HTTPException(403, "이 동아리의 담당자만 관리할 수 있습니다.")
    return Management(ctx, club, False)
