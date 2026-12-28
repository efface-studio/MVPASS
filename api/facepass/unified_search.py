"""Small, permission-scoped matches for the two management search dialogs."""

import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from .auth import Admin, admin
from .platform_console import Operator, operator
from .security import epoch
from .tenants import address

router = APIRouter(tags=["통합 검색"])
Term = Annotated[str, Query(min_length=1, max_length=80, pattern=r"^[^\x00-\x1f\x7f]+$")]


@router.get("/v1/admin/search")
def search(q: Term, site_id: UUID | None = None, ctx: Admin = Depends(admin)):
    # Apply the same site restriction even when the role cannot see any catalog.
    args = dict(org=ctx.org, site=ctx.allow_site(site_id), q=q.strip().lower(), now=epoch())
    if not args["q"]:
        return {}
    found = {}
    if ctx.contract.has("people"):
        found["people"] = ctx.conn.execute(
            """SELECT u.id,u.name,u.employee_no,u.affiliation FROM users u
               WHERE u.org_id=%(org)s AND (%(site)s::uuid IS NULL OR EXISTS (
                 SELECT 1 FROM access_permissions a WHERE a.org_id=u.org_id AND a.user_id=u.id
                   AND a.site_id=%(site)s))
               AND (strpos(lower(u.name),%(q)s)>0 OR strpos(lower(u.employee_no),%(q)s)>0
                    OR strpos(lower(u.affiliation),%(q)s)>0)
               ORDER BY (lower(u.employee_no)=%(q)s OR lower(u.name)=%(q)s) DESC,
                        u.name,u.id LIMIT 5""",
            args,
        ).fetchall()
    if ctx.contract.has("reservation"):
        found["bookings"] = ctx.conn.execute(
            """SELECT b.id,b.service,b.starts,u.name AS user_name,w.name AS site_name
               FROM reservations b JOIN workplaces w ON (w.org_id,w.id)=(b.org_id,b.site_id)
               LEFT JOIN users u ON (u.org_id,u.id)=(b.org_id,b.user_id)
               WHERE b.org_id=%(org)s AND (%(site)s::uuid IS NULL OR b.site_id=%(site)s)
                 AND (strpos(lower(b.service),%(q)s)>0 OR strpos(lower(u.name),%(q)s)>0)
               ORDER BY (b.canceled_at IS NULL AND b.ends>%(now)s) DESC,
                        abs(b.starts-%(now)s),b.id LIMIT 5""",
            args,
        ).fetchall()
    if ctx.contract.has("room") or ctx.contract.has("item"):
        found["resources"] = ctx.conn.execute(
            """SELECT r.id,r.kind,r.name,w.name AS site_name FROM resources r
               JOIN workplaces w ON (w.org_id,w.id)=(r.org_id,r.site_id)
               WHERE r.org_id=%(org)s AND (%(site)s::uuid IS NULL OR r.site_id=%(site)s)
                 AND r.kind=ANY(%(kinds)s) AND NOT r.archived AND w.deleted_at IS NULL
                 AND (strpos(lower(r.name),%(q)s)>0 OR strpos(lower(w.name),%(q)s)>0)
               ORDER BY (lower(r.name)=%(q)s) DESC,r.name,r.id LIMIT 5""",
            {**args, "kinds": ctx.contract.kinds},
        ).fetchall()
    if ctx.contract.has("visitor"):
        found["events"] = ctx.conn.execute(
            """SELECT e.id,e.name,e.starts,e.site_id,w.name AS site_name FROM events e
               JOIN workplaces w ON (w.org_id,w.id)=(e.org_id,e.site_id)
               WHERE e.org_id=%(org)s AND (%(site)s::uuid IS NULL OR e.site_id=%(site)s)
                 AND w.enabled AND w.deleted_at IS NULL
                 AND (strpos(lower(e.name),%(q)s)>0 OR strpos(lower(e.location),%(q)s)>0)
               ORDER BY (lower(e.name)=%(q)s) DESC,e.starts DESC,e.id LIMIT 5""",
            args,
        ).fetchall()
    if ctx.role in ("owner", "manager") and ctx.contract.has("clubs", "member"):
        found["clubs"] = ctx.conn.execute(
            """SELECT c.id,c.name,c.field,c.site_id,w.name AS site_name FROM clubs c
               JOIN workplaces w ON (w.org_id,w.id)=(c.org_id,c.site_id)
               WHERE c.org_id=%(org)s AND (%(site)s::uuid IS NULL OR c.site_id=%(site)s)
                 AND w.enabled AND w.deleted_at IS NULL
                 AND (strpos(lower(c.name),%(q)s)>0 OR strpos(lower(c.field),%(q)s)>0)
               ORDER BY (lower(c.name)=%(q)s) DESC,c.name,c.id LIMIT 5""",
            args,
        ).fetchall()
    return found


@router.get("/v1/platform/search")
def platform_search(q: Term, ctx: Operator = Depends(operator)):
    term = q.strip().lower()
    if not term:
        return {}
    try:
        slug = address(term)
    except ValueError:
        slug = term
    found = {
        "organizations": ctx.conn.execute(
            """SELECT id,name,slug FROM fp.organizations
               WHERE strpos(lower(name),%(term)s)>0 OR strpos(lower(slug),%(slug)s)>0
               ORDER BY (slug=%(slug)s OR lower(name)=%(term)s) DESC,name,id LIMIT 5""",
            dict(term=term, slug=slug),
        ).fetchall(),
        "approvals": ctx.conn.execute(
            """SELECT device_id,device,organization,site,slug||'.'||login AS account
               FROM control.face_devices
               WHERE strpos(lower(concat_ws(' ',organization,site,device,slug,slug||'.'||login)),%(term)s)>0
               ORDER BY (lower(coalesce(slug||'.'||login,''))=%(term)s) DESC,
                device,device_id LIMIT 5""",
            dict(term=term),
        ).fetchall(),
    }
    # An inquiry is searchable only by its complete receipt. Never decrypt contacts here.
    if re.fullmatch(r"MP-[0-9A-F]{12}", term.upper()):
        found["inquiries"] = ctx.conn.execute(
            """SELECT receipt FROM control.inquiries WHERE receipt=%s AND expires_at>now()""",
            (term.upper(),),
        ).fetchall()
    return found
