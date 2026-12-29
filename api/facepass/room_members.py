"""Single-use companion confirmations. Proof is scoped to a member session and room."""

import secrets
from dataclasses import dataclass
from uuid import UUID

from fastapi import HTTPException

from . import resource_policy
from .db import Scope
from .member_access import LIVE
from .room_party import NOTICE, Consent, Policy, Roster
from .security import canonical


def proof(ctx: Scope, site: UUID, room: UUID, code: str, options: Policy) -> bytes:
    return ctx.cfg.mac(
        "room-invitation",
        ctx.org.bytes
        + site.bytes
        + room.bytes
        + code.encode()
        + canonical(options.model_dump(mode="json")),
    )


def issue(
    ctx: Scope, account: UUID, session: bytes, data: Consent, now: int, expiry: int, options: Policy
):
    if data.count_quota != options.count_quota:
        raise HTTPException(
            409, "개인 한도 적용 조건이 바뀌었습니다. 페이지를 새로 열고 다시 확인해 주세요."
        )
    if not data.agree or not ctx.site:
        raise HTTPException(422, "동반 참여와 정보 제공에 동의해 주세요.")
    code = f"{secrets.randbelow(10**12):012}"
    expires = min(now + 900, expiry)
    if expires <= now:
        raise HTTPException(401, "회원으로 다시 로그인해 주세요.")
    ctx.conn.execute(
        """INSERT INTO room_invitations(
           org_id,site_id,resource_id,account_id,session_digest,proof,role,notice,issued_at,expires_at
           ) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
           ON CONFLICT(org_id,site_id,resource_id,account_id) DO UPDATE SET
           session_digest=excluded.session_digest, proof=excluded.proof, role=excluded.role,
           notice=excluded.notice, issued_at=excluded.issued_at, expires_at=excluded.expires_at""",
        (
            ctx.org,
            ctx.site,
            data.resource_id,
            account,
            session,
            proof(ctx, ctx.site, data.resource_id, code, options),
            data.role,
            NOTICE,
            now,
            expires,
        ),
    )
    ctx.audit("room.party_code", data.resource_id, ctx.site)
    return {"code": code, "expires_at": expires}


@dataclass(frozen=True)
class Verified:
    user: UUID
    name: str
    issued: int
    notice: str


def redeem(
    ctx: Scope,
    site: UUID,
    room: UUID,
    roster: Roster,
    applicant: UUID | None,
    now: int,
    options: Policy,
) -> dict[str, Verified]:
    offered = {entry.code: entry.role for entry in roster.entries if entry.code}
    if not offered:
        return {}
    ctx.contract.require("member")
    keys = {proof(ctx, site, room, code, options): code for code in offered}
    # Consume only in the same transaction as the final reservation. A failed
    # time/roster check rolls back every deletion. Acquire locks in a stable order.
    matches = ctx.conn.execute(
        """SELECT i.proof,i.role,i.issued_at,i.notice,u.name,u.id AS user_id
          FROM room_invitations i JOIN web_members m ON
          (i.org_id,i.site_id,i.account_id)=(m.org_id,m.site_id,m.id) """
        + LIVE
        + """ AND s.digest=i.session_digest AND i.site_id=%(site)s AND i.resource_id=%(room)s
         AND i.expires_at>%(now)s AND i.proof=ANY(%(proofs)s::bytea[]) AND i.notice=%(notice)s
         ORDER BY i.account_id FOR UPDATE OF i FOR SHARE OF m,p,u""",
        dict(org=ctx.org, site=site, room=room, now=now, proofs=list(keys), notice=NOTICE),
    ).fetchall()
    result = {}
    for row in matches:
        code = keys[row["proof"]]
        if offered[code] == row["role"] and row["user_id"] != applicant:
            result[code] = Verified(row["user_id"], row["name"], row["issued_at"], row["notice"])
    if len(result) != len(offered) or len({m.user for m in result.values()}) != len(offered):
        raise HTTPException(422, "동반 참여 번호와 역할을 확인하거나 새 번호를 받아 주세요.")
    ctx.conn.execute(
        """DELETE FROM room_invitations WHERE org_id=%s AND site_id=%s AND resource_id=%s
           AND proof=ANY(%s::bytea[])""",
        (ctx.org, site, room, list(keys)),
    )
    return result


def check_overlaps(
    ctx: Scope,
    site: UUID,
    users: list[UUID],
    start: int,
    end: int,
    now: int,
    exclude: UUID | None = None,
    *,
    enforce: bool = True,
):
    if not users:
        return
    conflict = ctx.conn.execute(
        """
        SELECT 1 FROM applications a WHERE a.org_id=%s AND a.site_id=%s
        AND a.kind='room' AND a.id IS DISTINCT FROM %s::uuid
        AND a.state IN ('pending','approved','in_use')
        AND (a.state='in_use' OR coalesce(a.deadline,a.ends)>%s)
        AND a.starts<%s AND a.ends>%s
        AND (%s OR (a.conditions->'roster'->>'block_overlap'='true' AND a.conditions->'roster'->>'mode'<>'simple'))
        AND (a.member_user=ANY(%s::uuid[]) OR EXISTS(
           SELECT FROM room_members rm WHERE (rm.org_id,rm.site_id,rm.application_id)=(a.org_id,a.site_id,a.id)
           AND rm.user_id=ANY(%s::uuid[])))
        LIMIT 1""",
        (ctx.org, site, exclude, now, end, start, enforce, users, users),
    ).fetchone()
    if conflict:
        raise HTTPException(409, "참여 회원에게 같은 시간에 다른 대관 예약이 있습니다.")


def check(
    ctx: Scope,
    site: UUID,
    asset: dict,
    start: int,
    end: int,
    now: int,
    rules: resource_policy.Conditions,
    options: Policy,
    users: list[UUID],
    exclude: UUID | None = None,
):
    check_overlaps(ctx, site, users, start, end, now, exclude, enforce=options.block_overlap)
    for user in sorted(users):
        data = resource_policy.member_info(
            ctx, site, user, now, end if rules.require_valid_until_end else now
        )
        if rules.groups and data["affiliation"] not in rules.groups:
            raise HTTPException(409, "동반 회원의 이용 자격을 확인해 주세요.")
        if options.count_quota:
            resource_policy.check_quota(
                ctx, site, asset, user, rules.quota, 1, start, end, now, exclude
            )


def answers(roster: Roster, verified: dict[str, Verified]) -> list[dict]:
    # Never store the pass itself or a login in a form answer or an export.
    rows = []
    for item in roster.entries:
        if item.code:
            rows.append(dict(role=item.role, member=True, name=verified[item.code].name))
        else:
            rows.append(dict(member=False, **item.model_dump(exclude_none=True, exclude={"code"})))
    return rows


def record(ctx: Scope, site: UUID, ref: UUID, members: dict[str, Verified], options: Policy):
    if not members:
        return
    with ctx.conn.cursor() as cursor:
        cursor.executemany(
            """INSERT INTO room_members(org_id,site_id,application_id,user_id,charge_quota,joined_at,notice)
               VALUES(%s,%s,%s,%s,%s,%s,%s)""",
            [
                (ctx.org, site, ref, m.user, options.count_quota, m.issued, m.notice)
                for m in members.values()
            ],
        )
