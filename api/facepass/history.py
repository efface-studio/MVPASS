"""The ledger keeps IDs. Resolve only currently visible accounts and kiosks."""

from datetime import date, datetime, time, timedelta
from typing import Literal
from unicodedata import normalize
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Query

from .audit_labels import ACTIONS, FACE_CLIENT_LINK, FACE_LINK, display_action
from .auth import Admin
from .tenant_address import display_kiosk, kiosk_term

KST = ZoneInfo("Asia/Seoul")
SearchText = Query("", max_length=100, pattern=r"^[^\x00-\x1f\x7f]*$")


class History:
    def __init__(
        self,
        q: str = SearchText,
        by: Literal["any", "actor", "target", "record"] = "any",
        start: date | None = None,
        end: date | None = None,
    ):
        if start and end and start > end:
            raise HTTPException(422, "조회 기간을 확인해 주세요.")
        if (start and start.year < 1900) or (end and end.year >= 9999):
            raise HTTPException(422, "조회 날짜를 확인해 주세요.")
        self.term = normalize("NFC", q).strip().lower()
        self.params = {
            "q": self.term,
            "by": by,
            "start": datetime.combine(start, time.min, KST) if start else None,
            "end": datetime.combine(end + timedelta(days=1), time.min, KST) if end else None,
            "labels": self.matching(ACTIONS),
        }

    def matching(self, actions):
        return [key for key, label in actions.items() if self.term and self.term in label.lower()]


def ledger(ctx: Admin, site: UUID | None, filters: History, action: str, limit: int, offset: int):
    params = {
        **filters.params,
        "org": ctx.org,
        "site": site,
        "actor": ctx.actor,
        "owner": ctx.role == "owner",
        "kiosk": ctx.contract.has("kiosk"),
        "slug": ctx.kiosk_code,
        "account": kiosk_term(filters.term),
        "action": FACE_CLIENT_LINK if action == FACE_LINK else action,
        "client_link": FACE_CLIENT_LINK,
        "face_link": FACE_LINK,
        "limit": limit,
        "offset": offset,
    }
    rows = ctx.conn.execute(
        """WITH journal AS (
        SELECT l.id,l.action,l.site_id,l.actor_id,l.target_id,l.created_at,
            i.id IS NOT NULL AS platform_actor,w.name AS site_name,
            CASE WHEN i.id IS NOT NULL THEN '서비스 운영자'
                 ELSE coalesce(a.login,da.name,wa.name) END AS actor_name,
            coalesce(dt.name,wt.name) AS target_name,
            %(slug)s||'.'||ka.login AS actor_kiosk, %(slug)s||'.'||kt.login AS target_kiosk
        FROM audit_logs l
        LEFT JOIN workspace_issuers i ON (i.org_id,i.id)=(l.org_id,l.actor_id)
        LEFT JOIN admins a ON (%(owner)s OR l.actor_id=%(actor)s)
            AND (a.org_id,a.id)=(l.org_id,l.actor_id)
        LEFT JOIN workplaces w ON (w.org_id,w.id)=(l.org_id,l.site_id)
        LEFT JOIN workplaces wa ON (wa.org_id,wa.id)=(l.org_id,l.actor_id)
        LEFT JOIN workplaces wt ON (wt.org_id,wt.id)=(l.org_id,l.target_id)
        LEFT JOIN devices da ON %(kiosk)s AND (da.org_id,da.id)=(l.org_id,l.actor_id)
        LEFT JOIN devices dt ON %(kiosk)s AND (dt.org_id,dt.id)=(l.org_id,l.target_id)
        LEFT JOIN kiosk_accounts ka ON (ka.org_id,ka.device_id)=(da.org_id,da.id)
        LEFT JOIN kiosk_accounts kt ON (kt.org_id,kt.device_id)=(dt.org_id,dt.id)
        WHERE l.org_id=%(org)s AND (%(site)s::uuid IS NULL OR l.site_id=%(site)s)
          AND (%(action)s='' OR l.action=%(action)s)
          AND (%(start)s::timestamptz IS NULL OR l.created_at>=%(start)s)
          AND (%(end)s::timestamptz IS NULL OR l.created_at<%(end)s)
        ) SELECT j.*,count(*) OVER() AS total FROM journal j WHERE
          %(q)s='' OR (%(by)s='any' AND (
             j.action=ANY(%(labels)s::text[])
             OR strpos(lower(CASE j.action WHEN %(client_link)s THEN %(face_link)s ELSE j.action END),%(q)s)>0
             OR strpos(lower(j.site_name),%(q)s)>0))
          OR (%(by)s IN ('any','record') AND strpos(j.id::text,%(q)s)>0)
          OR (%(by)s IN ('any','actor') AND
             (strpos(lower(concat_ws(chr(31),j.actor_id,j.actor_name,j.actor_kiosk)),%(q)s)>0
              OR strpos(j.actor_kiosk,%(account)s)>0))
          OR (%(by)s IN ('any','target') AND
             (strpos(lower(concat_ws(chr(31),j.target_id,j.target_name,j.target_kiosk)),%(q)s)>0
              OR strpos(j.target_kiosk,%(account)s)>0))
        ORDER BY j.created_at DESC,j.id DESC LIMIT %(limit)s OFFSET %(offset)s""",
        params,
    ).fetchall()
    for row in rows:
        row["title"] = ACTIONS.get(row["action"], row["action"])
        row["action"] = display_action(row["action"])
        for key in ("actor_kiosk", "target_kiosk"):
            row[key] = display_kiosk(row[key])
    return rows


def known_actions(ctx: Admin, site: UUID | None):
    entries = ctx.conn.execute(
        """SELECT DISTINCT action FROM audit_logs
           WHERE org_id=%s AND (%s::uuid IS NULL OR site_id=%s)""",
        (ctx.org, site, site),
    ).fetchall()
    return {display_action(r["action"]): ACTIONS.get(r["action"], r["action"]) for r in entries}
