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
        self.groups: dict[str, dict[str, int]] = {}

    def add(self, day, key: str, count: int, group: str, segment: str):
        i = (day - self.start).days
        target = self.previous if i < 0 else self.daily[i]
        target[key] = target.get(key, 0) + count
        if i >= 0:
            items = self.groups.setdefault(group, {})
            items[segment] = items.get(segment, 0) + count

    def result(self):
        return {
            "start": self.start,
            "as_of": self.params["end"] - 1,
            "daily": self.daily,
            "previous": self.previous,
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
            """SELECT (to_timestamp(moment) AT TIME ZONE 'Asia/Seoul')::date AS d,
                      purpose,method,count(*) AS total
               FROM visits WHERE org_id=%(org)s AND (%(site)s::uuid IS NULL OR site_id=%(site)s)
               AND purpose=ANY(%(purposes)s::text[])
               AND moment>=%(base)s AND moment<%(end)s
               AND (moment<%(prior_end)s OR moment>=%(start)s)
               GROUP BY 1,2,3""",
            params,
        ).fetchall()
        for row in rows:
            period.add(row["d"], row["purpose"], row["total"], "methods", row["method"])
    if kinds:
        rows = ctx.conn.execute(
            """SELECT (to_timestamp(submitted_at) AT TIME ZONE 'Asia/Seoul')::date AS d,
                      kind,state,count(*) AS total
               FROM applications WHERE org_id=%(org)s AND (%(site)s::uuid IS NULL OR site_id=%(site)s)
               AND kind=ANY(%(kinds)s::text[])
               AND submitted_at>=%(base)s AND submitted_at<%(end)s
               AND (submitted_at<%(prior_end)s OR submitted_at>=%(start)s)
               GROUP BY 1,2,3""",
            params,
        ).fetchall()
        for row in rows:
            period.add(row["d"], row["kind"], row["total"], "applications", row["state"])
    return period.result()


@router.get("/v1/platform/overview/trends")
def customer_trends(days: int = Query(7, ge=1, le=30), ctx: Operator = Depends(operator)):
    # The operator dashboard needs customer counts, never members or contact fields.
    period = Period(days)
    companies = ctx.conn.execute(
        """SELECT (created_at AT TIME ZONE 'Asia/Seoul')::date AS d,plan,count(*) AS total
           FROM fp.organizations
           WHERE created_at>=to_timestamp(%(base)s) AND created_at<to_timestamp(%(end)s)
           AND (created_at<to_timestamp(%(prior_end)s) OR created_at>=to_timestamp(%(start)s))
           GROUP BY 1,2""",
        period.params,
    ).fetchall()
    inquiries = ctx.conn.execute(
        """SELECT (created_at AT TIME ZONE 'Asia/Seoul')::date AS d,status,count(*) AS total
           FROM control.inquiries WHERE expires_at>now()
           AND created_at>=to_timestamp(%(base)s) AND created_at<to_timestamp(%(end)s)
           AND (created_at<to_timestamp(%(prior_end)s) OR created_at>=to_timestamp(%(start)s))
           GROUP BY 1,2""",
        period.params,
    ).fetchall()
    for row in companies:
        period.add(row["d"], "organizations", row["total"], "plans", row["plan"])
    for row in inquiries:
        period.add(row["d"], "inquiries", row["total"], "inquiries", row["status"])
    return period.result()
