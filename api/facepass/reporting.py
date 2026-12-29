from datetime import datetime
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from . import sheets
from .admin import page
from .audit_labels import display_action
from .auth import Admin, admin
from .history import History, known_actions, ledger
from .security import log_seal
from .sheets import spreadsheet

router = APIRouter(prefix="/v1/admin", tags=["현황 및 이력"])
ZONE = ZoneInfo("Asia/Seoul")
RESULTS = {
    "approved": "승인",
    "denied": "거부",
    "reported": "오프라인 승인 보고",
    "unconfirmed": "결과 미확인",
}
REASONS = {
    "attended": "출석 완료",
    "redeemed": "예약 사용 완료",
    "already_attended": "이미 출석함",
    "no_reservation": "현재 유효한 예약 없음",
    "already_used": "이미 사용한 예약",
    "online_required": "온라인 확인 필요",
    "matched": "본인 및 권한 확인",
    "unknown": "미등록",
    "forbidden": "권한 없음",
    "spoof": "라이브니스 실패",
    "ambiguous": "후보 구분 불가",
    "untrusted": "단말 검증 필요",
    "stale": "권한·시각 불일치",
    "expired": "기간 만료",
    "evidence": "판정 근거 부족",
    "multiple": "다중 얼굴",
    "quality": "품질 미달",
    "offline": "오프라인 보고",
    "unconfirmed": "서버 승인 미확인",
}


@router.get("/dashboard")
def dashboard(site_id: UUID | None = None, ctx: Admin = Depends(admin)):
    site = ctx.allow_site(site_id)
    local = datetime.now(ZONE)
    start = int(local.replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
    scope = {"org": ctx.org, "site": site, "start": start, "end": start + 86400}
    counts = ctx.conn.execute(
        """SELECT
        (SELECT count(*) FROM workplaces WHERE org_id=%(org)s AND deleted_at IS NULL
            AND (%(site)s::uuid IS NULL OR id=%(site)s)) AS sites,
        (SELECT count(*) FROM users u WHERE u.org_id=%(org)s AND u.enabled AND
          (%(site)s::uuid IS NULL OR EXISTS (SELECT 1 FROM access_permissions a
            WHERE a.org_id=u.org_id AND a.user_id=u.id AND a.site_id=%(site)s))) AS people,
        count(*) FILTER(WHERE state='paired' AND last_seen>now()-interval '135 seconds') AS online,
        count(*) FILTER(WHERE state='paired' AND (last_seen IS NULL OR last_seen<=now()-interval '135 seconds')) AS offline,
        count(*) FILTER(WHERE state='paired' AND health IN ('camera','thermal','memory')) AS errors,
        count(*) FILTER(WHERE state!='wiped') AS devices
        FROM devices WHERE org_id=%(org)s AND (%(site)s::uuid IS NULL OR site_id=%(site)s)""",
        scope,
    ).fetchone()
    hours = ctx.conn.execute(
        """SELECT ((occurred_at-%(start)s)/3600)::int AS hour,
        count(*) FILTER(WHERE result='approved') AS approved, count(*) FILTER(WHERE result='denied') AS denied,
        count(*) FILTER(WHERE result='reported') AS reported,count(*) FILTER(WHERE result='unconfirmed') AS unconfirmed
        FROM access_logs WHERE org_id=%(org)s AND (%(site)s::uuid IS NULL OR site_id=%(site)s)
        AND occurred_at>=%(start)s AND occurred_at<%(end)s GROUP BY 1 ORDER BY 1""",
        scope,
    ).fetchall()
    visit_hours = ctx.conn.execute(
        """SELECT ((moment-%(start)s)/3600)::int AS hour,
        count(*) FILTER(WHERE purpose='attendance') AS attendance,
        count(*) FILTER(WHERE purpose='reservation') AS redeemed
        FROM active_visits WHERE org_id=%(org)s AND (%(site)s::uuid IS NULL OR site_id=%(site)s)
        AND day=%(day)s GROUP BY 1 ORDER BY 1""",
        {**scope, "day": local.date()},
    ).fetchall()
    upcoming = ctx.conn.execute(
        """SELECT count(*) AS scheduled,
        count(*) FILTER (WHERE r.starts<=%(now)s) AS waiting,
        min(r.starts) FILTER (WHERE r.starts>%(now)s) AS next_start
        FROM reservations r
        WHERE r.org_id=%(org)s AND (%(site)s::uuid IS NULL OR r.site_id=%(site)s)
        AND r.canceled_at IS NULL AND r.starts<%(end)s AND r.ends>%(now)s
        AND NOT EXISTS (SELECT 1 FROM active_visits v WHERE
        (v.org_id,v.site_id,v.reservation_id)=(r.org_id,r.site_id,r.id))""",
        {**scope, "now": int(local.timestamp())},
    ).fetchone()
    totals = ctx.conn.execute(
        """SELECT count(*) FILTER (WHERE purpose='attendance') AS attendance,
           count(*) FILTER (WHERE purpose='reservation') AS redeemed,
           count(*) FILTER (WHERE method IN ('operator','local_operator')) AS manual,
           count(DISTINCT user_id) AS unique_visitors,
           count(*) FILTER (WHERE mode='offline') AS offline_visits
           FROM active_visits
           WHERE org_id=%(org)s AND day=%(day)s AND (%(site)s::uuid IS NULL OR site_id=%(site)s)
           AND purpose=ANY(%(purposes)s::text[])""",
        dict(org=ctx.org, site=site, day=local.date(), purposes=ctx.contract.purposes),
    ).fetchone()
    if not ctx.contract.has("people"):
        counts["people"] = 0
    if not ctx.contract.has("kiosk"):
        counts.update(online=0, offline=0, errors=0, devices=0)
    if not ctx.contract.has("face"):
        hours = []
    if "attendance" not in ctx.contract.purposes:
        totals["attendance"] = 0
        for hour in visit_hours:
            hour["attendance"] = 0
    if not ctx.contract.has("reservation"):
        upcoming.update(scheduled=0, waiting=0, next_start=None)
        totals["redeemed"] = 0
        for hour in visit_hours:
            hour["redeemed"] = 0
    if not ctx.contract.has("manual"):
        totals["manual"] = 0
    visit_hours = [h for h in visit_hours if h["attendance"] or h["redeemed"]]
    return {
        **totals,
        **upcoming,
        **counts,
        "visit_hours": visit_hours,
        "date": local.date(),
        "hours": hours,
        **{key: sum(h[key] for h in hours) for key in RESULTS},
    }


class Search:
    def __init__(
        self,
        site_id: UUID | None = None,
        device_id: UUID | None = None,
        user_id: UUID | None = None,
        result: Literal["approved", "denied", "reported", "unconfirmed"] | None = None,
        mode: Literal["online", "offline"] | None = None,
        q: str = Query("", max_length=80),
        since: int | None = Query(None, ge=0, le=253402300799),
        until: int | None = Query(None, ge=0, le=253402300799),
    ):
        self.values = dict(
            site=site_id,
            device=device_id,
            user=user_id,
            result=result,
            mode=mode,
            q=q,
            since=since,
            until=until,
        )

    def rows(self, ctx: Admin, limit: int, offset: int = 0):
        args = dict(self.values, org=ctx.org, limit=limit, offset=offset)
        args["site"] = ctx.allow_site(args["site"])
        rows = ctx.conn.execute(
            """SELECT l.*,w.name AS site_name,d.name AS device_name,u.name AS user_name,
                count(*) OVER() AS total FROM access_logs l
            JOIN workplaces w ON (l.org_id,l.site_id)=(w.org_id,w.id)
            JOIN devices d ON (l.org_id,l.device_id)=(d.org_id,d.id)
            LEFT JOIN users u ON (l.org_id,l.user_id)=(u.org_id,u.id)
            WHERE l.org_id=%(org)s AND (%(site)s::uuid IS NULL OR l.site_id=%(site)s)
            AND (%(device)s::uuid IS NULL OR l.device_id=%(device)s)
            AND (%(user)s::uuid IS NULL OR l.user_id=%(user)s)
            AND (%(result)s::text IS NULL OR l.result=%(result)s)
            AND (%(mode)s::text IS NULL OR l.mode=%(mode)s)
            AND (%(since)s::bigint IS NULL OR l.occurred_at>=%(since)s)
            AND (%(until)s::bigint IS NULL OR l.occurred_at<%(until)s)
            AND (%(q)s='' OR strpos(lower(u.name),lower(%(q)s))>0 OR strpos(lower(u.employee_no),lower(%(q)s))>0
                 OR strpos(lower(d.name),lower(%(q)s))>0 OR strpos(lower(w.name),lower(%(q)s))>0)
            ORDER BY l.occurred_at DESC,l.id DESC LIMIT %(limit)s OFFSET %(offset)s""",
            args,
        ).fetchall()
        for row in rows:
            if row["seal"] != log_seal(ctx.cfg, row):
                raise HTTPException(
                    409, "기록 무결성 오류가 발생했습니다. 보안 담당자에게 알려 주세요"
                )
            for key in ("seal", "event_hash", "org_id", "lease_id"):
                row.pop(key)
            row["method"] = "face"
            row["explanation"] = REASONS.get(row["reason"], "확인 필요")
        return rows


@router.get("/logs")
def logs(
    search: Search = Depends(),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0, le=1000000),
    ctx: Admin = Depends(admin),
):
    ctx.contract.require("face")
    return page(search.rows(ctx, limit, offset))


@router.get("/logs.xlsx", response_class=Response)
def export(search: Search = Depends(), ctx: Admin = Depends(admin)):
    ctx.contract.require("xlsx", "face")
    if ctx.role == "auditor":
        raise HTTPException(403, "조회 전용 계정은 다운로드할 수 없습니다")
    rows = search.rows(ctx, 10001)
    result = spreadsheet(
        "인증 기록",
        "facepass.xlsx",
        ["일시 (한국 시간)", "사업장", "단말", "사용자", "결과", "사유", "방식", "연결"],
        [
            [
                datetime.fromtimestamp(r["occurred_at"], ZONE).strftime("%Y-%m-%d %H:%M:%S"),
                r["site_name"],
                r["device_name"],
                r["user_name"] or "—",
                RESULTS[r["result"]],
                r["explanation"],
                "얼굴인식",
                "온라인" if r["mode"] == "online" else "오프라인",
            ]
            for r in rows
        ],
    )
    ctx.audit("logs.exported", site=search.values["site"])
    return result


@router.get("/audit")
def audits(
    site_id: UUID | None = None,
    limit: int | None = Query(None, ge=1, le=100),
    offset: int = Query(0, ge=0, le=10000000),
    action: str = Query("", max_length=100, pattern=r"^[a-zA-Z0-9._-]*$"),
    filters: History = Depends(),
    excel: bool = False,
    ctx: Admin = Depends(admin),
):
    ctx.contract.require("audit")
    site = ctx.allow_site(site_id)
    if excel:
        sheets.require(ctx)
        return sheets.admin_file(
            ctx, "audit", site, ledger(ctx, site, filters, action, sheets.FETCH_ROWS, 0)
        )
    if (
        limit
        or offset
        or action
        or filters.term
        or filters.params["start"]
        or filters.params["end"]
    ):
        result = page(ledger(ctx, site, filters, action, limit or 15, offset))
        return {**result, "actions": known_actions(ctx, site)}
    # Older clients consume an array and depend on its shape.
    entries = ctx.conn.execute(
        """SELECT id,actor_id,action,target_id,site_id,created_at,
       EXISTS(SELECT FROM workspace_issuers i WHERE i.org_id=l.org_id AND i.id=l.actor_id)
           AS platform_actor FROM audit_logs l
       WHERE org_id=%s AND (%s::uuid IS NULL OR site_id=%s) ORDER BY created_at DESC LIMIT 100""",
        (ctx.org, site, site),
    ).fetchall()
    for entry in entries:
        entry["action"] = display_action(entry["action"])
    return entries
