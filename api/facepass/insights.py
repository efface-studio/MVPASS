"""Bounded, aggregate-only views for the two home screens."""

from datetime import datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query

from .auth import Admin, admin
from .platform_console import Operator, operator
from .reporting import ZONE

router = APIRouter(tags=["홈 통계"])


class Period:
    """Korean days through the current second, compared at the same time of day."""

    def __init__(self, days: int):
        now = datetime.now(ZONE).replace(microsecond=0)
        self.start = now.date() - timedelta(days=days - 1)
        first = now.replace(hour=0, minute=0, second=0, microsecond=0)
        first -= timedelta(days=days - 1)
        previous = first - timedelta(days=days)
        cutoff = now + timedelta(seconds=1)
        self.params = {
            "base": int(previous.timestamp()),
            "start": int(first.timestamp()),
            "prior_end": int((cutoff - timedelta(days=days)).timestamp()),
            "end": int(cutoff.timestamp()),
        }
        self.daily: list[dict[str, int]] = [{} for _ in range(days)]
        self.previous: dict[str, int] = {}
        self.prior_daily: list[dict[str, int]] = [{} for _ in range(days)]
        self.hours: list[dict[str, int]] = [{} for _ in range(24)]
        self.prior_hours: list[dict[str, int]] = [{} for _ in range(24)]
        self.sites: dict[str, dict[str, dict[str, int]]] = {}
        self.groups: dict[str, dict[str, int]] = {}

    @staticmethod
    def increment(target: dict[str, int], key: str, count: int):
        target[key] = target.get(key, 0) + count

    def add(self, day, hour: int, key: str, count: int, group: str, segment: str):
        i = (day - self.start).days
        if i < 0:
            self.increment(self.previous, key, count)
            self.increment(self.prior_daily[i + len(self.daily)], key, count)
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
            "as_of": self.params["end"] - 1,
            "daily": self.daily,
            "previous": self.previous,
            "prior_daily": self.prior_daily,
            "hours": self.hours,
            "prior_hours": self.prior_hours,
            "sites": [{"name": name, **self.sites[name]} for name in sorted(self.sites)],
            "groups": self.groups,
        }


@router.get("/v1/admin/dashboard/trends")
def usage_trends(
    site_id: UUID | None = None, days: int = Query(7, ge=1, le=30), ctx: Admin = Depends(admin)
):
    site = ctx.allow_site(site_id)
    purposes = ctx.contract.purposes
    kinds = ctx.contract.kinds
    if not purposes and not kinds:
        raise HTTPException(403, "이용 또는 신청 기능을 사용하는 기관에서 확인할 수 있습니다.")
    period = Period(days)
    params = {**period.params, "org": ctx.org, "site": site, "purposes": purposes, "kinds": kinds}
    if purposes:
        rows = ctx.conn.execute(
            """SELECT (to_timestamp(v.moment) AT TIME ZONE 'Asia/Seoul')::date AS d,
                      extract(hour FROM to_timestamp(v.moment) AT TIME ZONE 'Asia/Seoul')::int AS hour,
                      v.purpose AS metric, v.method AS segment, count(*) AS total,
                      CASE WHEN w.deleted_at IS NULL THEN w.name ELSE '삭제된 사업장' END AS site,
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
            """SELECT (to_timestamp(a.submitted_at) AT TIME ZONE 'Asia/Seoul')::date AS d,
                      extract(hour FROM to_timestamp(a.submitted_at) AT TIME ZONE 'Asia/Seoul')::int AS hour,
                      a.kind AS metric, a.state AS segment, count(*) AS total,
                      CASE WHEN w.deleted_at IS NULL THEN w.name ELSE '삭제된 사업장' END AS site,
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
    return period.result()


@router.get("/v1/platform/overview/trends")
def customer_trends(days: int = Query(7, ge=1, le=30), ctx: Operator = Depends(operator)):
    # The operator dashboard needs customer counts, never members or contact fields.
    period = Period(days)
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
        if row["d"] >= period.start:
            period.increment(
                period.groups.setdefault("availability", {}),
                "enabled" if row["enabled"] else "paused",
                row["total"],
            )
    for row in inquiries:
        period.add(row["d"], row["hour"], "inquiries", row["total"], "inquiries", row["status"])
    return period.result()
