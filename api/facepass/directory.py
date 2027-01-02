"""User lists, scoped registration status and Korean name search."""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal
from unicodedata import normalize
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import Query
from psycopg import Connection

from .auth import Admin
from .db import bind
from .features import Contract
from .security import epoch

KST = ZoneInfo("Asia/Seoul")
INITIALS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"


def initials(value: str) -> str | None:
    # Build only bounded syllable ranges from known initials, never accept
    # regular expressions from the caller. One consonant is too broad.
    value = "".join(value.split())
    if not 2 <= len(value) <= 12:
        return None
    parts = []
    for c in value:
        if c in INITIALS:
            index = INITIALS.index(c)
        elif 0x1100 <= ord(c) <= 0x1112:
            index = ord(c) - 0x1100
        else:
            return None
        first = 0xAC00 + index * 588
        parts.append(f"[{chr(first)}-{chr(first + 587)}]")
    return "".join(parts)


class Directory:
    def __init__(
        self,
        q: str = Query("", max_length=80, pattern=r"^[^\x00-\x1f\x7f]*$"),
        enabled: bool | None = None,
        account: Literal["all", "linked", "unlinked"] | None = None,
        face: Literal["registered", "none", "shared", "local"] | None = None,
        expiry: Literal["expired", "week", "month", "days30"] | None = None,
    ):
        self.q = normalize("NFC", q).strip()
        self.enabled = enabled
        self.account = account
        self.face = face
        self.expiry = expiry

    def time_range(self, now: int):
        if not self.expiry:
            return None, None
        if self.expiry == "expired":
            return 0, now + 1
        today = datetime.fromtimestamp(now, KST).replace(hour=0, minute=0, second=0, microsecond=0)
        if self.expiry == "month":
            start = today.replace(day=1)
            end = (start + timedelta(days=32)).replace(day=1)
            return int(start.timestamp()), int(end.timestamp())
        return now + 1, now + 1 + (7 if self.expiry == "week" else 30) * 86400


@dataclass(frozen=True)
class DirectoryReader:
    conn: Connection
    org: UUID
    site: UUID | None
    contract: Contract


def shared_members(ctx: DirectoryReader, site: UUID | None, now: int) -> list[str]:
    # Only return destination permission IDs. As in face_roster, temporarily
    # widen the source read, never the candidate user search or its result.
    if not ctx.contract.has("face") or not ctx.contract.operations.face_sharing:
        return []
    if ctx.site:
        bind(ctx.conn, ctx.org)
    try:
        pairs = ctx.conn.execute(
            """SELECT DISTINCT dest.site_id::text || '/' || dest.user_id::text AS pair
            FROM access_permissions dest
            JOIN users u ON (u.org_id,u.id)=(dest.org_id,dest.user_id)
            JOIN workplaces w ON (w.org_id,w.id)=(dest.org_id,dest.site_id)
            JOIN access_permissions src ON (src.org_id,src.user_id)=(dest.org_id,dest.user_id)
              AND src.site_id!=dest.site_id
            JOIN workplaces origin ON (origin.org_id,origin.id)=(src.org_id,src.site_id)
            WHERE dest.org_id=%(org)s AND (%(site)s::uuid IS NULL OR dest.site_id=%(site)s)
            AND u.enabled AND w.enabled AND w.deleted_at IS NULL AND origin.enabled AND origin.deleted_at IS NULL
            AND dest.enabled AND src.enabled AND NOT src.face_blocked AND NOT dest.face_blocked
            AND greatest(dest.starts,src.starts)<=%(now)s AND least(dest.ends,src.ends)>%(now)s
            AND ((src.basis IS NOT NULL AND origin.model_version=w.model_version AND src.site_id=(
                SELECT f.site_id FROM face_templates f
                WHERE (f.org_id,f.user_id)=(dest.org_id,dest.user_id)
                  AND f.version=w.model_version AND (f.site_id=dest.site_id OR f.share_org)
                ORDER BY (f.site_id=dest.site_id) DESC,f.enrolled_at DESC,f.site_id LIMIT 1
            )) OR EXISTS (
                SELECT 1 FROM trial_face_templates ft
                JOIN web_members m ON (m.org_id,m.site_id,m.user_id)=(ft.org_id,ft.site_id,ft.user_id)
                WHERE (ft.org_id,ft.site_id,ft.user_id)=(src.org_id,src.site_id,src.user_id)
                AND ft.share_org AND ft.expires>%(now)s
            ))""",
            dict(org=ctx.org, site=site, now=now),
        ).fetchall()
    finally:
        if ctx.site:
            bind(ctx.conn, ctx.org, ctx.site)
    return [r["pair"] for r in pairs]


def directory(
    ctx: Admin,
    site: UUID | None,
    f: Directory,
    limit: int,
    offset: int,
    picked: list[UUID] | None = None,
):
    if f.account:
        ctx.owner()
        ctx.contract.require("member")
    if f.face:
        ctx.contract.require("face")
    return directory_rows(
        DirectoryReader(ctx.conn, ctx.org, ctx.site, ctx.contract),
        ctx.allow_site(site),
        f,
        limit,
        offset,
        picked,
    )


def directory_rows(
    ctx: DirectoryReader,
    site: UUID | None,
    f: Directory,
    limit: int,
    offset: int,
    picked: list[UUID] | None = None,
):
    now = epoch()
    start, end = f.time_range(now)
    # Filter on a single permission before pagination. NOT MATERIALIZED lets
    # PostgreSQL skip unrequested face checks on ordinary directory reads.
    return ctx.conn.execute(
        """WITH memberships AS NOT MATERIALIZED (
            SELECT p.user_id,p.site_id,w.name AS site_name,p.enabled,p.service_only,p.starts,p.ends,
                CASE WHEN %(faces)s THEN p.basis END AS basis,
                %(faces)s AND EXISTS (SELECT 1 FROM local_members l
                   WHERE (l.org_id,l.site_id,l.user_id)=(p.org_id,p.site_id,p.user_id)
                     AND NOT l.retired AND l.expires_at>%(now)s) AS local_enrolled,
                %(faces)s AND ((f.version IS NOT NULL AND f.version IS NOT DISTINCT FROM w.model_version)
                   OR EXISTS (SELECT 1 FROM trial_face_templates ft
                     WHERE (ft.org_id,ft.site_id,ft.user_id)=(p.org_id,p.site_id,p.user_id)
                     AND ft.expires>%(now)s)) AS enrolled,
                (p.site_id::text||'/'||p.user_id::text) IN (SELECT unnest(%(shared)s::text[])) AS shared_enrolled
            FROM access_permissions p JOIN workplaces w ON (w.org_id,w.id)=(p.org_id,p.site_id)
            LEFT JOIN face_templates f ON (f.org_id,f.site_id,f.user_id)=(p.org_id,p.site_id,p.user_id)
            WHERE p.org_id=%(org)s AND w.deleted_at IS NULL
        ), selected AS (
            SELECT u.id,u.name,u.employee_no,u.affiliation,u.enabled,m.login AS web_login,
                count(*) OVER() AS total
            FROM users u
            LEFT JOIN web_members m ON %(account)s::text IS NOT NULL
                AND (m.org_id,m.user_id)=(u.org_id,u.id)
                AND (%(site)s::uuid IS NULL OR m.site_id=%(site)s)
            WHERE u.org_id=%(org)s AND (%(enabled)s::bool IS NULL OR u.enabled=%(enabled)s)
            AND (%(picked)s::uuid[] IS NULL OR u.id=ANY(%(picked)s))
            AND CASE %(account)s::text WHEN 'linked' THEN m.id IS NOT NULL
                WHEN 'unlinked' THEN m.id IS NULL ELSE true END
            AND (%(q)s='' OR strpos(lower(u.name),lower(%(q)s))>0
              OR strpos(m.login,lower(%(q)s))>0
              OR strpos(lower(u.employee_no),lower(%(q)s))>0
              OR strpos(lower(u.affiliation),lower(%(q)s))>0
              OR translate(u.name,' ·ㆍ','') COLLATE "C" ~ %(initials)s::text)
            AND ((%(site)s::uuid IS NULL AND %(start)s::bigint IS NULL AND coalesce(%(face)s::text,'none')='none')
              OR EXISTS (SELECT FROM memberships m WHERE m.user_id=u.id
                AND (%(site)s::uuid IS NULL OR m.site_id=%(site)s)
                AND (%(start)s::bigint IS NULL OR (m.ends>=%(start)s AND m.ends<%(end)s))
                AND CASE %(face)s::text
                    WHEN 'registered' THEN m.enrolled
                    WHEN 'shared' THEN m.shared_enrolled AND NOT m.enrolled
                    WHEN 'local' THEN m.local_enrolled
                    WHEN 'none' THEN NOT (m.enrolled OR m.local_enrolled OR m.shared_enrolled)
                    ELSE true END))
            AND (%(face)s::text IS DISTINCT FROM 'none' OR %(site)s::uuid IS NOT NULL OR NOT EXISTS (
                SELECT FROM memberships m WHERE m.user_id=u.id
                    AND (m.enrolled OR m.local_enrolled OR m.shared_enrolled)))
            ORDER BY (lower(u.employee_no)=lower(%(q)s)) DESC,(lower(u.name)=lower(%(q)s)) DESC,
                u.name,u.id LIMIT %(limit)s OFFSET %(offset)s
        )
        SELECT u.*,coalesce((SELECT json_agg(to_jsonb(m)-'user_id' ORDER BY m.site_name,m.site_id)
                       FROM memberships m WHERE m.user_id=u.id),'[]') AS permissions
        FROM selected u ORDER BY (lower(u.employee_no)=lower(%(q)s)) DESC,
            (lower(u.name)=lower(%(q)s)) DESC,u.name,u.id""",
        dict(
            org=ctx.org,
            site=site,
            enabled=f.enabled,
            picked=picked,
            account=f.account,
            face=f.face,
            start=start,
            end=end,
            now=now,
            faces=ctx.contract.has("face"),
            shared=shared_members(ctx, site, now),
            q=f.q,
            initials=initials(f.q),
            limit=limit,
            offset=offset,
        ),
    ).fetchall()
