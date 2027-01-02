"""Bounded, permission-scoped pages for the two management search dialogs."""

import re
import unicodedata
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from .applications import KEEP, status
from .auth import Admin, admin
from .directory import initials
from .platform_console import Operator, operator
from .security import epoch
from .tenant_address import address, kiosk_term

router = APIRouter(tags=["통합 검색"])
Term = Annotated[str, Query(min_length=1, max_length=80, pattern=r"^[^\x00-\x1f\x7f]+$")]
Offset = Annotated[int, Query(ge=0, le=1000000)]
PAGE = 5


def criteria(raw: str, offset: int) -> dict:
    term = unicodedata.normalize("NFC", raw).strip().lower()
    # LIKE ALL allows words in any order across the displayed fields. Escape
    # LIKE metacharacters as well as binding the values as SQL parameters.
    # chr(31) separates columns so space folding never fabricates a word
    # by adjoining two unrelated fields. The request excludes control chars.
    words = [
        "%" + re.sub(r"([\\%_])", r"\\\1", word) + "%"
        for word in re.split(r"[\s·ㆍ]+", term)
        if word
    ]
    return dict(q=term, words=words, limit=PAGE + 1, offset=offset)


def page(groups: dict[str, list[dict]]) -> dict:
    result = {key: rows[:PAGE] for key, rows in groups.items()}
    if any(len(rows) > PAGE for rows in groups.values()):
        return {**result, "has_more": True}
    return result


@router.get("/v1/admin/search")
def search(
    q: Term,
    site_id: UUID | None = None,
    offset: Offset = 0,
    locations: bool = False,
    ctx: Admin = Depends(admin),
):
    # Check site access even if the query is empty or the contract has no catalog.
    args = dict(
        **criteria(q, offset),
        org=ctx.org,
        site=ctx.allow_site(site_id),
        now=epoch(),
        kinds=ctx.contract.kinds,
    )
    if not args["words"]:
        return {}
    found = {}
    if ctx.contract.has("people"):
        # Account logins and local membership numbers are owner-only lookups.
        # Return the ordinary people projection, never pending forms or credentials.
        found["people"] = ctx.conn.execute(
            """SELECT u.id,u.name,u.employee_no,u.affiliation,
                      CASE WHEN %(locations)s THEN ARRAY(SELECT w.name FROM access_permissions p
                       JOIN workplaces w ON (w.org_id,w.id)=(p.org_id,p.site_id)
                       WHERE p.org_id=u.org_id AND p.user_id=u.id AND w.deleted_at IS NULL
                         AND (%(site)s::uuid IS NULL OR w.id=%(site)s)
                       ORDER BY w.name,w.id LIMIT 3) END AS locations FROM users u
               LEFT JOIN web_members m ON %(members)s AND (m.org_id,m.user_id)=(u.org_id,u.id)
                   AND (%(site)s::uuid IS NULL OR m.site_id=%(site)s)
               LEFT JOIN center_profiles c ON %(profiles)s
                   AND (c.org_id,c.site_id,c.account_id)=(m.org_id,m.site_id,m.id)
               WHERE u.org_id=%(org)s AND (%(site)s::uuid IS NULL OR EXISTS (
                 SELECT 1 FROM access_permissions a WHERE a.org_id=u.org_id AND a.user_id=u.id
                   AND a.site_id=%(site)s))
                 AND (u.id::text=%(q)s OR translate(u.name,' ·ㆍ','') COLLATE "C" ~ %(initials)s::text
                      OR lower(translate(concat_ws(chr(31),u.name,u.employee_no,
                      u.affiliation,m.login,c.number),' ·ㆍ','')) LIKE ALL(%(words)s))
               ORDER BY (lower(u.employee_no)=%(q)s OR lower(u.name)=%(q)s
                    OR m.login=%(q)s OR c.number=%(q)s) DESC NULLS LAST,
                    u.name,u.id LIMIT %(limit)s OFFSET %(offset)s""",
            dict(
                **args,
                initials=initials(args["q"]),
                locations=locations,
                members=ctx.role == "owner" and ctx.contract.has("member"),
                profiles=ctx.contract.has("member_profile"),
            ),
        ).fetchall()
        if not locations:
            for row in found["people"]:
                row.pop("locations")
    if ctx.contract.has("reservation"):
        found["bookings"] = ctx.conn.execute(
            """SELECT b.id,b.service,b.starts,u.name AS user_name,w.name AS site_name
               FROM reservations b JOIN workplaces w ON (w.org_id,w.id)=(b.org_id,b.site_id)
               LEFT JOIN users u ON (u.org_id,u.id)=(b.org_id,b.user_id)
               WHERE b.org_id=%(org)s AND (%(site)s::uuid IS NULL OR b.site_id=%(site)s)
                 AND (b.id::text=%(q)s OR lower(translate(concat_ws(chr(31),b.service,u.name,
                      u.employee_no,u.affiliation,w.name),' ·ㆍ','')) LIKE ALL(%(words)s))
               ORDER BY (b.canceled_at IS NULL AND b.ends>%(now)s) DESC,
                        abs(b.starts-%(now)s),b.id LIMIT %(limit)s OFFSET %(offset)s""",
            args,
        ).fetchall()
    if ctx.contract.has("room") or ctx.contract.has("item"):
        found["resources"] = ctx.conn.execute(
            """SELECT r.id,r.kind,r.name,w.name AS site_name FROM resources r
               JOIN workplaces w ON (w.org_id,w.id)=(r.org_id,r.site_id)
               WHERE r.org_id=%(org)s AND (%(site)s::uuid IS NULL OR r.site_id=%(site)s)
                 AND r.kind=ANY(%(kinds)s) AND NOT r.archived AND w.deleted_at IS NULL
                 AND (r.id::text=%(q)s OR lower(translate(concat_ws(chr(31),r.name,w.name,
                      CASE r.kind WHEN 'room' THEN '장소 공간 대관' ELSE '물품 장비 대여' END),
                      ' ·ㆍ','')) LIKE ALL(%(words)s))
               ORDER BY (lower(r.name)=%(q)s) DESC,r.name,r.id LIMIT %(limit)s OFFSET %(offset)s""",
            args,
        ).fetchall()
    if ctx.contract.has("visitor"):
        found["events"] = ctx.conn.execute(
            """SELECT e.id,e.name,e.starts,e.site_id,w.name AS site_name FROM events e
               JOIN workplaces w ON (w.org_id,w.id)=(e.org_id,e.site_id)
               WHERE e.org_id=%(org)s AND (%(site)s::uuid IS NULL OR e.site_id=%(site)s)
                 AND w.enabled AND w.deleted_at IS NULL
                 AND (e.id::text=%(q)s OR lower(translate(concat_ws(chr(31),e.name,e.location,w.name),
                      ' ·ㆍ','')) LIKE ALL(%(words)s))
               ORDER BY (lower(e.name)=%(q)s) DESC,e.starts DESC,e.id LIMIT %(limit)s OFFSET %(offset)s""",
            args,
        ).fetchall()
    if ctx.contract.has("clubs", "member") and ctx.role in ("owner", "manager"):
        found["clubs"] = ctx.conn.execute(
            """SELECT c.id,c.name,c.field,c.site_id,w.name AS site_name FROM clubs c
               JOIN workplaces w ON (w.org_id,w.id)=(c.org_id,c.site_id)
               WHERE c.org_id=%(org)s AND (%(site)s::uuid IS NULL OR c.site_id=%(site)s)
                 AND w.enabled AND w.deleted_at IS NULL
                 AND (c.id::text=%(q)s OR lower(translate(concat_ws(chr(31),c.name,c.field,w.name),
                      ' ·ㆍ','')) LIKE ALL(%(words)s))
               ORDER BY (lower(c.name)=%(q)s) DESC,c.name,c.id LIMIT %(limit)s OFFSET %(offset)s""",
            args,
        ).fetchall()
    if ctx.contract.kinds:
        # Only the member link can be used to find an applicant. Do not decrypt
        # guest submissions, inspect expired contacts or reveal them to auditors.
        rows = ctx.conn.execute(
            """SELECT a.id,a.site_id,a.kind,a.version,a.starts,w.name AS site_name,
                      coalesce(a.resource_name,a.event_name) AS name,
                      a.state,a.event_id,a.ends,a.pickup_until,a.deadline
               FROM applications a JOIN workplaces w ON (w.org_id,w.id)=(a.org_id,a.site_id)
               LEFT JOIN users u ON %(applicants)s AND (u.org_id,u.id)=(a.org_id,a.member_user)
                 AND a.contact_box IS NOT NULL AND a.ends>%(since)s
               WHERE a.org_id=%(org)s AND (%(site)s::uuid IS NULL OR a.site_id=%(site)s)
                 AND a.kind=ANY(%(kinds)s) AND w.deleted_at IS NULL
                 AND (a.id::text=%(q)s OR lower(translate(concat_ws(chr(31),a.resource_name,
                      a.event_name,a.event_location,w.name,u.name,u.employee_no),
                      ' ·ㆍ','')) LIKE ALL(%(words)s))
               ORDER BY a.submitted_at DESC,a.id LIMIT %(limit)s OFFSET %(offset)s""",
            dict(
                **args,
                applicants=ctx.role != "auditor" and ctx.contract.has("people"),
                since=args["now"] - KEEP,
            ),
        ).fetchall()
        found["applications"] = [
            {
                **{
                    k: row[k]
                    for k in ("id", "site_id", "kind", "version", "starts", "site_name", "name")
                },
                "state": status(row, args["now"]),
            }
            for row in rows
        ]
    return page(found)


@router.get("/v1/platform/search")
def platform_search(q: Term, offset: Offset = 0, ctx: Operator = Depends(operator)):
    args = criteria(q, offset)
    if not args["words"]:
        return {}
    term = args["q"]
    args["account"] = kiosk_term(term)
    try:
        args["slug"] = address(term)
    except ValueError:
        args["slug"] = term
    found = {
        "organizations": ctx.conn.execute(
            """SELECT o.id,o.name,o.slug,o.enabled FROM fp.organizations o
               WHERE lower(translate(concat_ws(chr(31),o.name,o.slug),' ·ㆍ','')) LIKE ALL(%(words)s)
                 OR o.id::text=%(q)s OR o.slug=%(slug)s
                 OR EXISTS (SELECT 1 FROM control.addresses a
                            WHERE a.org_id=o.id AND a.slug=%(slug)s)
               ORDER BY (o.slug=%(slug)s OR lower(o.name)=%(q)s) DESC,o.name,o.id
               LIMIT %(limit)s OFFSET %(offset)s""",
            args,
        ).fetchall(),
        "approvals": ctx.conn.execute(
            """SELECT device_id,device,organization,site,kiosk_code||'.'||login AS account
               FROM control.face_devices JOIN (SELECT id AS org_id,kiosk_code FROM fp.organizations) codes USING(org_id)
               WHERE device_id::text=%(q)s OR slug=%(slug)s OR
                 strpos(kiosk_code||'.'||login,%(account)s)>0 OR
                 lower(translate(concat_ws(chr(31),organization,site,device,slug,kiosk_code||'.'||login,
                    regexp_replace(app_version,'^moveface-','','i'),
                    CASE WHEN moveface THEN '출석 미기록' ELSE '무브패스' END),
                    ' ·ㆍ','')) LIKE ALL(%(words)s)
               ORDER BY (lower(coalesce(kiosk_code||'.'||login,''))=%(account)s) DESC,
                device,device_id LIMIT %(limit)s OFFSET %(offset)s""",
            args,
        ).fetchall(),
    }
    for org in found["organizations"]:
        if not org.pop("enabled"):
            org["paused"] = True
    # An inquiry is searchable only by its complete receipt. Never decrypt contacts here.
    receipt = re.fullmatch(r"MP[ -]?([0-9A-F]{12})", term.upper())
    if receipt and not offset:
        found["inquiries"] = ctx.conn.execute(
            """SELECT receipt FROM control.inquiries WHERE receipt=%s AND expires_at>now()""",
            ("MP-" + receipt[1],),
        ).fetchall()
    return page(found)
