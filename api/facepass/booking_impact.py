"""Detect newly closed segments without changing any existing reservation."""

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from uuid import UUID

from .db import Scope
from .resource_policy import KST
from .security import canonical
from .timetable import Calendar, midnight

PAGE_SIZE = 20
Span = tuple[int, int]


def open_spans(policy: Calendar | None, day: date) -> list[Span]:
    base = midnight(day)
    if policy is None:
        return [(base, base + 86400)]
    hours, _ = policy.hours(day)
    if not hours:
        return []
    cursor, end = base + 60 * hours.start, base + 60 * hours.end
    spans = []
    for begin, finish in sorted(policy.stops(day)):
        if begin >= end:
            break
        if begin > cursor:
            spans.append((cursor, begin))
        cursor = max(cursor, finish)
    if cursor < end:
        spans.append((cursor, end))
    return spans


def lost_spans(previous: Calendar | None, proposed: Calendar, day: date) -> list[Span]:
    """Subtract two sorted half-open sets. A second closure may affect a kept booking."""
    result = []
    remaining = iter(open_spans(proposed, day))
    slot = next(remaining, None)
    for start, end in open_spans(previous, day):
        while slot and slot[0] < end:
            if slot[0] > start:
                result.append((start, slot[0]))
            start = max(start, slot[1])
            if start >= end:
                break
            slot = next(remaining, None)
        if start < end:
            result.append((start, end))
    return result


@dataclass(frozen=True)
class Impact:
    total: int = 0
    token: str | None = None
    rows: tuple[dict, ...] = ()
    offset: int = 0
    page_size: int = PAGE_SIZE


def conflicts(
    ctx: Scope,
    site: UUID,
    resource: UUID | None,
    revision: int,
    previous: Calendar | None,
    proposed: Calendar | None,
    now: int,
    offset: int = 0,
) -> Impact:
    hours = ("first_day", "last_day", "weekly", "blocks", "breaks", "special", "closures")
    if not proposed or (
        previous and all(getattr(previous, key) == getattr(proposed, key) for key in hours)
    ):
        return Impact()
    # An override with null settings inherits site rules. Do not include rooms
    # using an independent calendar in the review of a site's default.
    rows = ctx.conn.execute(
        """SELECT a.id, a.resource_id, r.name, a.starts, a.ends, a.state
           FROM applications a
           JOIN resources r ON (r.org_id,r.site_id,r.id)=(a.org_id,a.site_id,a.resource_id)
           WHERE a.org_id=%s AND a.site_id=%s AND a.kind='room' AND a.ends>%s
             AND (a.state='in_use' OR (a.state IN ('approved','pending') AND
                 coalesce(a.deadline,a.pickup_until,a.ends)>%s))
             AND (a.resource_id=%s::uuid OR (%s::uuid IS NULL AND NOT EXISTS (
                 SELECT 1 FROM booking_rules b
                 WHERE (b.org_id,b.site_id,b.resource_id)=(a.org_id,a.site_id,a.resource_id)
                   AND b.settings IS NOT NULL)))
           ORDER BY a.starts,a.id""",
        (ctx.org, site, now, now, resource, resource),
    )
    days: dict[date, list[Span]] = {}
    impacted = []
    preview = []
    for row in rows:
        start, end = max(row["starts"], now), row["ends"]
        day = datetime.fromtimestamp(start, KST).date()
        while midnight(day) < end:
            if day not in days:
                days[day] = lost_spans(previous, proposed, day)
            if any(begin < end and start < finish for begin, finish in days[day]):
                if offset <= len(impacted) < offset + PAGE_SIZE:
                    preview.append({key: row[key] for key in ("name", "starts", "ends", "state")})
                impacted.append(
                    (
                        str(row["id"]),
                        str(row["resource_id"]),
                        row["starts"],
                        row["ends"],
                        row["state"],
                    )
                )
                break
            day += timedelta(days=1)
    if not impacted:
        return Impact()
    evidence = canonical(
        [
            str(ctx.org),
            str(site),
            str(resource),
            str(ctx.actor),
            revision,
            proposed.model_dump(mode="json"),
            impacted,
        ]
    )
    return Impact(
        len(impacted), ctx.cfg.mac("room-calendar-review", evidence).hex(), tuple(preview), offset
    )
