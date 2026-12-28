"""Korean calendar windows for both home screens and their workbooks."""

from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query

from . import insight_sheets, sheets
from .auth import Admin, admin
from .platform_console import Operator, operator
from .reporting import ZONE
from .visits import visit_seal

router = APIRouter(tags=["홈 통계"])


class Period:
    """Korean days through the current second, compared at the same time of day."""

    def __init__(
        self,
        days: int,
        start: date | None = None,
        end: date | None = None,
        compare: date | None = None,
        snapshot: int | None = None,
    ):
        clock = datetime.now(ZONE).replace(microsecond=0)
        if snapshot is not None and not int(clock.timestamp()) - 86400 <= snapshot <= int(
            clock.timestamp()
        ):
            raise HTTPException(422, "조회 시각이 지났습니다. 통계를 새로고침해 주세요.")
        now = datetime.fromtimestamp(snapshot, ZONE) if snapshot is not None else clock
        self.snapshot = int(now.timestamp())
        if (start is None) != (end is None):
            raise HTTPException(422, "시작일과 종료일을 함께 선택해 주세요.")
        last = end or now.date()
        self.start = start or last - timedelta(days=days - 1)
        days = (last - self.start).days + 1
        if not 1 <= days <= 366 or self.start.year < 2000 or last > now.date():
            raise HTTPException(422, "2000년부터 오늘까지 최대 366일을 선택해 주세요.")
        self.prior_start = compare or self.start - timedelta(days=days)
        if self.prior_start.year < 1998 or (self.start - self.prior_start).days < days:
            raise HTTPException(422, "비교 기간은 조회 기간보다 앞에 있어야 합니다.")
        self.partial = last == now.date()
        first = datetime.combine(self.start, datetime.min.time(), ZONE)
        previous = datetime.combine(self.prior_start, datetime.min.time(), ZONE)
        # Closed Korean days include 23:59:59. An open last day is compared
        # through the very same second, even for a custom non-adjacent period.
        cutoff = now + timedelta(seconds=1) if self.partial else first + timedelta(days=days)
        self.params = {
            "base": int(previous.timestamp()),
            "start": int(first.timestamp()),
            "prior_end": int((previous + (cutoff - first)).timestamp()),
            "end": int(cutoff.timestamp()),
        }
        self.daily: list[dict[str, int]] = [{} for _ in range(days)]
        self.previous: dict[str, int] = {}
        self.prior_daily: list[dict[str, int]] = [{} for _ in range(days)]
        self.hours: list[dict[str, int]] = [{} for _ in range(24)]
        self.prior_hours: list[dict[str, int]] = [{} for _ in range(24)]
        self.sites: dict[str, dict[str, dict[str, int]]] = {}
        self.groups: dict[str, dict[str, int]] = {}
        self.prior_groups: dict[str, dict[str, int]] = {}

    @staticmethod
    def increment(target: dict[str, int], key: str, count: int):
        target[key] = target.get(key, 0) + count

    def add(self, day, hour: int, key: str, count: int, group: str, segment: str):
        i = (day - self.start).days
        if i < 0:
            self.increment(self.previous, key, count)
            self.increment(self.prior_daily[(day - self.prior_start).days], key, count)
            self.increment(self.prior_groups.setdefault(group, {}), segment, count)
            self.increment(self.prior_hours[hour], key, count)
        else:
            self.increment(self.daily[i], key, count)
            self.increment(self.hours[hour], key, count)
            self.increment(self.groups.setdefault(group, {}), segment, count)

    def add_usage(self, rows, group: str):
        # The two grouping sets return separate series and site rows. Never
        # add site subtotals to the daily figures a second time.
        for row in rows:
            if row["d"] is None:
                item = self.sites.setdefault(row["site"], {"current": {}, "previous": {}})
                target = item["current" if row["recent"] else "previous"]
                self.increment(target, row["metric"], row["total"])
            else:
                self.add(row["d"], row["hour"], row["metric"], row["total"], group, row["segment"])

    def result(self):
        return {
            "start": self.start,
            "prior_start": self.prior_start,
            "prior_as_of": self.params["prior_end"] - 1,
            "snapshot": self.snapshot,
            "partial": self.partial,
            "prior_groups": self.prior_groups,
            "as_of": self.params["end"] - 1,
            "daily": self.daily,
            "previous": self.previous,
            "prior_daily": self.prior_daily,
            "hours": self.hours,
            "prior_hours": self.prior_hours,
            "sites": [{"name": name, **self.sites[name]} for name in sorted(self.sites)],
            "groups": self.groups,
        }


def window(
    days: int = Query(7, ge=1, le=30),
    start: date | None = None,
    end: date | None = None,
    compare: date | None = None,
    snapshot: int | None = None,
) -> Period:
    return Period(days, start, end, compare, snapshot)


Axis = Literal["day", "weekday", "hour"]

# Match the user-visible application states, including pending event waitlists.
APPLICATION_STATE = """CASE
    WHEN a.event_id IS NOT NULL AND a.state='pending' THEN
        CASE WHEN a.ends>%(now)s THEN 'waiting' ELSE 'expired' END
    WHEN a.state IN ('pending','approved') AND
         (a.deadline<=%(now)s OR (a.event_id IS NULL AND a.ends<=%(now)s)) THEN 'expired'
    WHEN a.state='approved' AND a.pickup_until<=%(now)s THEN 'expired'
    ELSE a.state END"""
SITE_LABEL = "CASE WHEN w.deleted_at IS NULL THEN w.name ELSE '삭제된 사업장' END"


@router.get("/v1/admin/dashboard/trends")
def usage_trends(
    site_id: UUID | None = None,
    period: Period = Depends(window),
    ctx: Admin = Depends(admin),
    excel: bool = False,
    metric: str | None = Query(None, max_length=24),
    axis: Axis = "day",
):
    site = ctx.allow_site(site_id)
    purposes = ctx.contract.purposes
    kinds = ctx.contract.kinds
    if not purposes and not kinds:
        raise HTTPException(403, "이용 또는 신청 기능을 사용하는 기관에서 확인할 수 있습니다.")
    if excel:
        sheets.require(ctx)
    params = {
        **period.params,
        "org": ctx.org,
        "site": site,
        "purposes": purposes,
        "kinds": kinds,
        "now": period.snapshot,
    }
    if purposes:
        rows = ctx.conn.execute(
            f"""SELECT (to_timestamp(v.moment) AT TIME ZONE 'Asia/Seoul')::date AS d,
                      extract(hour FROM to_timestamp(v.moment) AT TIME ZONE 'Asia/Seoul')::int AS hour,
                      v.purpose AS metric, v.method AS segment, count(*) AS total,
                      {SITE_LABEL} AS site,
                      v.moment >= %(start)s AS recent
               FROM active_visits v JOIN workplaces w ON (v.org_id,v.site_id)=(w.org_id,w.id)
               WHERE v.org_id=%(org)s AND (%(site)s::uuid IS NULL OR v.site_id=%(site)s)
               AND v.purpose=ANY(%(purposes)s::text[])
               AND v.moment>=%(base)s AND v.moment<%(end)s
               AND (v.moment<%(prior_end)s OR v.moment>=%(start)s)
               GROUP BY GROUPING SETS ((1,2,3,4),(3,6,7))""",
            params,
        ).fetchall()
        period.add_usage(rows, "methods")
    if kinds:
        rows = ctx.conn.execute(
            f"""SELECT (to_timestamp(a.submitted_at) AT TIME ZONE 'Asia/Seoul')::date AS d,
                      extract(hour FROM to_timestamp(a.submitted_at) AT TIME ZONE 'Asia/Seoul')::int AS hour,
                      a.kind AS metric, {APPLICATION_STATE} AS segment, count(*) AS total,
                      {SITE_LABEL} AS site,
                      a.submitted_at >= %(start)s AS recent
               FROM applications a JOIN workplaces w ON (a.org_id,a.site_id)=(w.org_id,w.id)
               WHERE a.org_id=%(org)s AND (%(site)s::uuid IS NULL OR a.site_id=%(site)s)
               AND a.kind=ANY(%(kinds)s::text[])
               AND a.submitted_at>=%(base)s AND a.submitted_at<%(end)s
               AND (a.submitted_at<%(prior_end)s OR a.submitted_at>=%(start)s)
               GROUP BY GROUPING SETS ((1,2,3,4),(3,6,7))""",
            params,
        ).fetchall()
        period.add_usage(rows, "applications")
    if excel:
        place = ctx.workplace(site)["name"] if site else "전체 사업장"
        file = insight_sheets.trends(period.result(), purposes + kinds, metric, axis, place)
        ctx.audit("excel.trends", site=site)
        return file
    return period.result()


@router.get("/v1/platform/overview/trends")
def customer_trends(
    period: Period = Depends(window),
    ctx: Operator = Depends(operator),
    excel: bool = False,
    metric: str | None = Query(None, max_length=24),
    axis: Axis = "day",
):
    # The operator dashboard needs customer counts, never members or contact fields.
    companies = ctx.conn.execute(
        """SELECT (created_at AT TIME ZONE 'Asia/Seoul')::date AS d,plan,count(*) AS total,
                  extract(hour FROM created_at AT TIME ZONE 'Asia/Seoul')::int AS hour,enabled
           FROM fp.organizations
           WHERE created_at>=to_timestamp(%(base)s) AND created_at<to_timestamp(%(end)s)
           AND (created_at<to_timestamp(%(prior_end)s) OR created_at>=to_timestamp(%(start)s))
           GROUP BY 1,2,4,5""",
        period.params,
    ).fetchall()
    inquiries = ctx.conn.execute(
        """SELECT (created_at AT TIME ZONE 'Asia/Seoul')::date AS d,status,count(*) AS total,
                  extract(hour FROM created_at AT TIME ZONE 'Asia/Seoul')::int AS hour
           FROM control.inquiries WHERE expires_at>now()
           AND created_at>=to_timestamp(%(base)s) AND created_at<to_timestamp(%(end)s)
           AND (created_at<to_timestamp(%(prior_end)s) OR created_at>=to_timestamp(%(start)s))
           GROUP BY 1,2,4""",
        period.params,
    ).fetchall()
    for row in companies:
        period.add(row["d"], row["hour"], "organizations", row["total"], "plans", row["plan"])
        groups = period.groups if row["d"] >= period.start else period.prior_groups
        period.increment(
            groups.setdefault("availability", {}),
            "enabled" if row["enabled"] else "paused",
            row["total"],
        )
    for row in inquiries:
        period.add(row["d"], row["hour"], "inquiries", row["total"], "inquiries", row["status"])
    if excel:
        file = insight_sheets.trends(
            period.result(), ["organizations", "inquiries"], metric, axis, None
        )
        ctx.audit("excel.trends")
        return file
    return period.result()


class Point:
    """Current window or one point of its day/weekday/hour series."""

    def __init__(
        self,
        metric: str = Query(min_length=1, max_length=24),
        axis: Axis = "day",
        point: int | None = Query(None, ge=0, le=365),
        segment: str | None = Query(None, max_length=48),
        offset: int = Query(0, ge=0, le=1000000),
        period: Period = Depends(window),
    ):
        self.metric = metric
        self.snapshot = period.snapshot
        start = period.params["start"]
        end = period.params["end"]
        if point is not None:
            if point >= {"day": len(period.daily), "hour": 24, "weekday": 7}[axis]:
                raise HTTPException(422, "조회 기간에 없는 항목입니다.")
            if axis == "day":
                start += 86400 * point
                end = min(end, start + 86400)
        self.params = {
            "start": start,
            "end": end,
            "offset": offset,
            "now": self.snapshot,
            "segment": segment,
            "hour": point if axis == "hour" else None,
            "weekday": point + 1 if point is not None and axis == "weekday" else None,
        }

    def records(self, ctx: Admin | Operator, source: str, conditions: dict, group: str):
        # All subqueries project only the authorized set of visits, applications,
        # organizations or receipts. Filtering precedes counting and pagination.
        rows = ctx.conn.execute(
            f"""SELECT d.*,count(*) OVER() AS total FROM ({source}) d
              WHERE (%(segment)s::text IS NULL OR segment=%(segment)s)
              AND (%(hour)s::int IS NULL OR extract(hour FROM to_timestamp(moment) AT TIME ZONE 'Asia/Seoul')=%(hour)s)
              AND (%(weekday)s::int IS NULL OR extract(isodow FROM to_timestamp(moment) AT TIME ZONE 'Asia/Seoul')=%(weekday)s)
              ORDER BY moment DESC,id DESC LIMIT 20 OFFSET %(offset)s""",
            {**self.params, **conditions},
        ).fetchall()
        labels = insight_sheets.GROUPS[group][1]
        items = []
        for row in rows:
            if group == "methods" and row["seal"] != visit_seal(ctx.cfg, row):
                raise HTTPException(409, "이용 이력의 무결성을 확인할 수 없습니다.")
            items.append(
                {
                    "moment": row["moment"],
                    "title": row["title"],
                    "site": row.get("site"),
                    "type": insight_sheets.METRICS[row["metric"]][0],
                    "status": labels.get(row["segment"], row["segment"]),
                }
            )
        return {"total": rows[0]["total"] if rows else 0, "items": items}


@router.get("/v1/admin/dashboard/trends/records")
def usage_records(
    selection: Point = Depends(),
    site_id: UUID | None = None,
    place: str | None = Query(None, max_length=200),
    ctx: Admin = Depends(admin),
):
    if ctx.role == "auditor":
        raise HTTPException(403, "이 계정은 집계 화면만 확인할 수 있습니다.")
    site = ctx.allow_site(site_id)
    params = {"org": ctx.org, "site": site, "place": place}
    metric = selection.metric
    purposes = ctx.contract.purposes
    kinds = ctx.contract.kinds
    if purposes and (metric == "methods" or metric in purposes):
        source = f"""SELECT v.*,u.name AS title,{SITE_LABEL} AS site,v.method AS segment,v.purpose AS metric
              FROM active_visits v JOIN workplaces w ON (v.org_id,v.site_id)=(w.org_id,w.id)
              LEFT JOIN users u ON (v.org_id,v.user_id)=(u.org_id,u.id)
              WHERE v.org_id=%(org)s AND (%(site)s::uuid IS NULL OR v.site_id=%(site)s)
              AND (%(place)s::text IS NULL OR {SITE_LABEL}=%(place)s)
              AND v.purpose=ANY(%(allowed)s::text[])
              AND v.moment>=%(start)s AND v.moment<%(end)s"""
        params["allowed"] = purposes if metric == "methods" else [metric]
        return selection.records(ctx, source, params, "methods")
    if kinds and (metric == "applications" or metric in kinds):
        source = f"""SELECT a.id,a.submitted_at AS moment,coalesce(a.event_name,a.resource_name) AS title,
                     {SITE_LABEL} AS site,a.kind AS metric,{APPLICATION_STATE} AS segment
              FROM applications a JOIN workplaces w ON (a.org_id,a.site_id)=(w.org_id,w.id)
              WHERE a.org_id=%(org)s AND (%(site)s::uuid IS NULL OR a.site_id=%(site)s)
              AND (%(place)s::text IS NULL OR {SITE_LABEL}=%(place)s)
              AND a.kind=ANY(%(allowed)s::text[])
              AND a.submitted_at>=%(start)s AND a.submitted_at<%(end)s"""
        params["allowed"] = kinds if metric == "applications" else [metric]
        return selection.records(ctx, source, params, "applications")
    raise HTTPException(403, "이 기관에서 사용할 수 없는 지표입니다.")


@router.get("/v1/platform/overview/trends/records")
def customer_records(selection: Point = Depends(), ctx: Operator = Depends(operator)):
    if selection.metric == "inquiries":
        # The receipt and status are sufficient to locate the inquiry in the inbox.
        # Do not decrypt submission contents or return a contact here.
        source = """SELECT id,receipt AS title,status AS segment,'inquiries' AS metric,
                    floor(extract(epoch FROM created_at))::bigint AS moment
                  FROM control.inquiries WHERE expires_at>now()
                  AND created_at>=to_timestamp(%(start)s) AND created_at<to_timestamp(%(end)s)"""
        return selection.records(ctx, source, {}, "inquiries")
    if selection.metric in ("organizations", "plans", "availability"):
        by_plan = selection.metric == "plans"
        label = "plan" if by_plan else "CASE WHEN enabled THEN 'enabled' ELSE 'paused' END"
        source = f"""SELECT id,name AS title,{label} AS segment,'organizations' AS metric,
                    floor(extract(epoch FROM created_at))::bigint AS moment
                  FROM fp.organizations WHERE created_at>=to_timestamp(%(start)s)
                  AND created_at<to_timestamp(%(end)s)"""
        return selection.records(ctx, source, {}, "plans" if by_plan else "availability")
    raise HTTPException(403, "운영 현황에서 제공하지 않는 지표입니다.")
