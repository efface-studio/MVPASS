"""Organization operating rules, planned participants and actual attendance."""

from datetime import date
from uuid import UUID

from fastapi import HTTPException
from pydantic import Field, field_validator

from . import center_members
from .center_members import CENTER, age, today
from .db import Scope
from .member_access import ACTIVE
from .schema import Data, Label
from .service_policy import DEFAULT_LIMITS

DEFAULT_HOURS = 3


class SpaceSettings(Data):
    category: Label
    program: Label | None = None
    max_hours: int = Field(strict=True, ge=1, le=12)


class Companion(Data):
    number: str = Field(pattern=r"^[0-9]{8}$", repr=False)
    name: Label = Field(repr=False)

    @field_validator("name")
    @classmethod
    def valid_name(cls, value: str):
        return center_members.person_name(value)


class Party(Data):
    companions: list[Companion] = Field(max_length=500, repr=False)


def category(row: dict):
    return row.get("center_category") or "일반 공간"


def max_hours(row: dict):
    return row.get("center_max_hours") or DEFAULT_HOURS


def space_values(ctx: Scope, kind: str, config: SpaceSettings | None):
    intended = kind == "room" and ctx.contract.has("facility_visit")
    if intended != bool(config):
        raise HTTPException(422, "공간 분류와 최대 이용시간을 확인해 주세요.")
    return (config.category, config.max_hours) if config else (None, None)


def mask(name: str):
    return name[0] + ("*" if len(name) < 3 else "*" * (len(name) - 2) + name[-1])


def band(birth: date, on: date, limits=DEFAULT_LIMITS):
    years = age(birth, on)
    if years < 0:
        raise HTTPException(422, "이용일의 회원 생년월일을 확인해 주세요.")
    for bound, group in zip(limits, ("infant", "primary", "middle", "high", "youth"), strict=True):
        if years <= bound:
            return group
    return "adult"


def people(
    ctx: Scope,
    site: UUID,
    now: int,
    *,
    user: UUID | None = None,
    numbers: list[str] | None = None,
    subjects: list[UUID] | None = None,
    lookup: bytes | None = None,
):
    """Exact eligible matches only. Never search across sites or accept a substring."""
    ctx.contract.require(CENTER, "member")
    return ctx.conn.execute(
        """SELECT u.name,m.user_id,c.subject,c.number,c.site_id,c.detail_box,p.ends
        FROM web_members m JOIN center_profiles c
          ON (m.org_id,m.site_id,m.id,m.user_id)=(c.org_id,c.site_id,c.account_id,c.user_id) """
        + ACTIVE
        + """
        AND c.site_id=%(site)s AND (c.user_id=%(user)s OR c.number=ANY(%(numbers)s::text[])
             OR c.subject=ANY(%(subjects)s::uuid[]) OR c.lookup=%(lookup)s::bytea)
        ORDER BY c.subject FOR SHARE OF m,u,p,c""",
        {
            "org": ctx.org,
            "site": site,
            "now": now,
            "user": user,
            "numbers": numbers or [],
            "subjects": subjects or [],
            "lookup": lookup,
        },
    ).fetchall()


def by_numbers(ctx: Scope, site: UUID, now: int, leader: UUID, party: Party):
    values = party.companions
    if values:
        ctx.contract.require("facility_party")
    ensure_size(ctx, len(values) + 1)
    numbers = [v.number for v in values]
    rows = people(ctx, site, now, user=leader, numbers=numbers)
    first = next((r for r in rows if r["user_id"] == leader), None)
    matches = {r["number"]: r for r in rows}
    if not first or any(
        v.number not in matches or matches[v.number]["name"] != v.name for v in values
    ):
        raise HTTPException(409, "가입이 확정된 이용자의 이름과 회원번호를 다시 확인해 주세요.")
    return ordered(first, [matches[n] for n in numbers])


def ensure_size(ctx: Scope, total: int):
    limit = ctx.contract.operations.party_limit if ctx.contract.has("facility_party") else 1
    if not 1 <= total <= limit:
        raise HTTPException(422, f"대표자를 포함해 최대 {limit}명까지 등록할 수 있습니다.")


def by_subjects(ctx: Scope, site: UUID, now: int, ids: list[UUID]):
    matches = {r["subject"]: r for r in people(ctx, site, now, subjects=ids)}
    if not ids or any(i not in matches for i in ids):
        raise HTTPException(409, "회원 상태가 바뀌었습니다. 실제 이용자를 다시 확인해 주세요.")
    return ordered(matches[ids[0]], [matches[i] for i in ids[1:]])


def ordered(first: dict, rest: list[dict]):
    rows = [first, *rest]
    if len({r["subject"] for r in rows}) != len(rows):
        raise HTTPException(422, "대표자와 동반 이용자는 중복으로 등록할 수 없습니다.")
    return rows


def lock_people(ctx: Scope, site: UUID, rows: list[dict]):
    # The same companion can be included in concurrent bookings of different
    # rooms. Acquire the person locks in a stable order, then query conflicts.
    ctx.conn.execute(
        """SELECT pg_advisory_xact_lock(hashtextextended(%s || subject::text,191))
           FROM (SELECT unnest(%s::uuid[]) AS subject ORDER BY subject) t""",
        (f"{ctx.org}/{site}/", [r["subject"] for r in rows]),
    )


def check_period(
    ctx: Scope,
    site: UUID,
    rows: list[dict],
    starts: int,
    ends: int,
    now: int,
    exclude: UUID | None = None,
    *,
    historical=False,
):
    lock_people(ctx, site, rows)
    if not historical and any(r["ends"] < ends for r in rows):
        raise HTTPException(409, "이용 종료까지 회원 자격이 유효해야 합니다.")
    if ctx.conn.execute(
        """SELECT 1 FROM center_participants p JOIN applications a
             ON (a.org_id,a.site_id,a.id)=(p.org_id,p.site_id,p.application_id)
           WHERE p.org_id=%s AND p.site_id=%s AND p.subject=ANY(%s)
           AND a.id IS DISTINCT FROM %s::uuid AND (
              (NOT p.actual AND a.state='approved' AND coalesce(a.deadline,a.ends)>%s
                  AND a.starts<%s AND a.ends>%s)
              OR (p.actual AND a.state IN ('in_use','completed') AND a.started_at<%s
                  AND (a.finished_at>%s OR (a.state='in_use' AND a.ends>%s))))
           LIMIT 1""",
        (
            ctx.org,
            site,
            [r["subject"] for r in rows],
            exclude,
            now,
            ends,
            starts,
            ends,
            starts,
            starts,
        ),
    ).fetchone():
        raise HTTPException(409, "같은 시간에 다른 공간을 예약하거나 이용 중인 회원이 있습니다.")


def record(
    ctx: Scope,
    site: UUID,
    ref: UUID,
    rows: list[dict],
    *,
    at: int | None = None,
    limits=None,
    area: str | None = None,
    previous_residents: dict[UUID, bool] | None = None,
):
    actual = at is not None
    values = []
    for index, row in enumerate(rows):
        group = gender = resident = None
        if actual:
            details = center_members.unpack(ctx, row)
            retained = (previous_residents or {}).get(row["subject"])
            if retained is None and details["area"] != (area or ctx.contract.operations.area):
                raise HTTPException(
                    409, "거주 지역 기준이 변경되었습니다. 회원 웹의 내 정보에서 확인해 주세요."
                )
            group = band(
                date.fromisoformat(details["birth"]),
                today(at),
                limits or ctx.contract.operations.age_limits,
            )
            gender = details["gender"]
            resident = retained if retained is not None else details["resident"]
        values.append(
            (ctx.org, site, ref, row["subject"], actual, index == 0, group, gender, resident)
        )
    with ctx.conn.cursor() as cur:
        cur.executemany(
            """INSERT INTO center_participants(org_id,site_id,application_id,subject,actual,
               leader,age_band,gender,resident) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            values,
        )


def public_list(rows: list[dict]):
    return [
        {"name": mask(r["name"]), "last": r["number"][3:5], "leader": i == 0}
        for i, r in enumerate(rows)
    ]
