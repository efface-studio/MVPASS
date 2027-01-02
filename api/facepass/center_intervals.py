"""Optional center time units. Center membership, timetable and attendance rules remain intact."""

from dataclasses import dataclass
from uuid import UUID

from fastapi import HTTPException
from pydantic import Field

from .auth import Admin
from .db import Scope
from .schema import Data
from .service_policy import RoomMinutes


class Version(Data):
    revision: int = Field(ge=0, strict=True)
    site_revision: int = Field(ge=0, strict=True)
    contract_revision: int = Field(ge=0, strict=True)


class Edit(Version):
    minutes: RoomMinutes | None


@dataclass(frozen=True)
class Unit:
    minutes: RoomMinutes | None = None
    revision: int = 0


@dataclass(frozen=True)
class Units:
    default: RoomMinutes
    allowed: list[RoomMinutes]
    rows: dict[UUID | None, Unit]

    def effective(self, room: UUID | None) -> RoomMinutes:
        # Re-check both levels every time the platform changes its allow-list.
        for key in (room, None):
            minutes = self.rows.get(key, Unit()).minutes
            if minutes is not None and minutes in self.allowed:
                return minutes
        return self.default

    def version(self, ctx: Scope, room: UUID | None) -> Version:
        return Version(
            revision=self.rows.get(room, Unit()).revision,
            site_revision=self.rows.get(None, Unit()).revision,
            contract_revision=ctx.contract.revision,
        )

    def view(self, ctx: Scope, room: UUID | None) -> dict:
        return {
            **self.version(ctx, room).model_dump(),
            "allowed": sorted(self.allowed),
            "minutes": self.rows.get(room, Unit()).minutes,
            "effective": self.effective(room),
            "inherited": self.effective(None) if room else self.default,
        }


def lookup(ctx: Scope, site: UUID, rooms: list[UUID]) -> Units:
    policy = ctx.contract.operations
    rows = {}
    if policy.facility_intervals:
        rows = {
            row["resource_id"]: Unit(row["center_minutes"], row["center_revision"])
            for row in ctx.conn.execute(
                """SELECT resource_id,center_minutes,center_revision FROM booking_rules
                   WHERE org_id=%s AND site_id=%s AND center_revision>0
                   AND (resource_id IS NULL OR resource_id=ANY(%s::uuid[]))""",
                (ctx.org, site, rooms),
            )
        }
    return Units(policy.interval, policy.facility_intervals, rows)


def save(ctx: Admin, site: UUID, room: UUID | None, data: Edit) -> dict:
    current = lookup(ctx, site, [room] if room else [])
    if any(
        getattr(data, key) != value
        for key, value in current.version(ctx, room).model_dump().items()
    ):
        raise HTTPException(409, "시간 단위나 허용 범위가 바뀌었습니다. 다시 확인해 주세요.")
    if data.minutes is not None and data.minutes not in current.allowed:
        raise HTTPException(422, "운영자가 허용한 시간 단위만 사용할 수 있습니다.")
    ctx.conn.execute(
        """INSERT INTO booking_rules(org_id,site_id,resource_id,center_minutes,center_revision)
           VALUES(%s,%s,%s,%s,1)
           ON CONFLICT(org_id,site_id,resource_id) DO UPDATE SET center_minutes=excluded.center_minutes,
           center_revision=booking_rules.center_revision+1""",
        (ctx.org, site, room, data.minutes),
    )
    ctx.audit("room.interval_set" if data.minutes else "room.interval_reset", room or site, site)
    ctx.bump(site)
    return lookup(ctx, site, [room] if room else []).view(ctx, room)
