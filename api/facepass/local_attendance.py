"""Signed reports from explicitly commissioned, standalone attendance terminals.

These are records of local check-ins, never an identity assertion for another
service. This interface cannot create a biometric template, a booking or an
authorization lease. There is no endpoint for submitting a camera frame.
"""

import hmac
from datetime import datetime
from typing import Literal
from uuid import UUID, uuid4, uuid5

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, model_validator

from .db import bind
from .device import Terminal, terminal
from .schema import Code, Data, Digest, Label, SignedReply, Stamp
from .security import canonical, epoch
from .visits import KST, record_visit

router = APIRouter(prefix="/v1/device", tags=["단말 출석 동기화"])


class CheckIn(Data):
    at: Stamp
    method: Literal["face", "operator"]


class Member(Data):
    id: UUID
    name: Label
    affiliation: Label
    registered: Stamp
    agreed: Stamp
    expires: Stamp
    consent_version: Literal[1]
    link_code: str | None = Field(default=None, pattern=r"^[0-9]{10}$")
    entries: list[CheckIn] = Field(default_factory=list, max_length=64)

    @model_validator(mode="after")
    def valid_period(self):
        now = epoch()
        if (
            not 0 < self.registered <= self.agreed <= now + 30
            or not max(now, self.agreed) < self.expires
        ):
            raise ValueError("동의 시점과 기한을 확인하세요")
        start = datetime.fromtimestamp(self.registered, KST)
        try:
            limit = start.replace(year=start.year + 5)
        except ValueError:
            limit = start.replace(year=start.year + 5, day=28)
        if self.expires > int(limit.timestamp()):
            raise ValueError("저장 기간 초과")
        for e in self.entries:
            if e.at < self.registered or e.at >= self.expires or e.at > now + 30:
                raise ValueError("출석 시간이 유효하지 않습니다")
        return self


class Confirmation(CheckIn):
    id: UUID
    checked_at: Stamp
    token: Digest


class LocalSync(Data):
    app_version: Code
    health: Literal["ok", "camera", "memory", "thermal"]
    memory_mb: int | None = Field(default=None, ge=0, le=1048576, strict=True)
    member: Member | None = None
    retire: UUID | None = None
    propose: CheckIn | None = None
    confirm: Confirmation | None = None
    # Bounded reads allow a device to check for changes made by an administrator.
    check: list[UUID] = Field(default_factory=list, max_length=128)


def resolve(t: Terminal, ref: UUID):
    return t.conn.execute(
        """SELECT l.user_id,l.retired,l.expires_at,l.agreed_at,l.created_here,
        u.name,u.affiliation,u.enabled AS active,p.enabled,p.starts,p.ends,p.service_only
        FROM local_members l LEFT JOIN users u ON (u.org_id,u.id)=(l.org_id,l.user_id)
        LEFT JOIN access_permissions p ON (p.org_id,p.site_id,p.user_id)=(l.org_id,l.site_id,l.user_id)
        WHERE l.org_id=%s AND l.site_id=%s AND l.device_id=%s AND l.local_id=%s FOR UPDATE OF l""",
        (t.org, t.site, t.actor, ref),
    ).fetchone()


def redeem(t: Terminal, member: Member, now: int):
    # The code alone cannot redirect another member's attendance. Check the
    # current membership and both identifying fields under the same site lock.
    key = (t.org, t.site, t.actor)
    ticket = t.conn.execute(
        """SELECT e.user_id FROM enrollment_tickets e
        JOIN access_permissions a ON (a.org_id,a.site_id,a.user_id)=(e.org_id,e.site_id,e.user_id)
        JOIN users u ON (u.org_id,u.id)=(a.org_id,a.user_id)
        WHERE e.org_id=%s AND e.site_id=%s AND e.device_id=%s AND e.ticket_hash=%s
        AND e.expires_at>now() AND e.local_attempts<5 AND a.service_only
        AND u.enabled AND a.enabled AND a.starts<=%s AND a.ends>%s
        AND lower(normalize(u.name))=lower(normalize(%s))
        AND lower(normalize(u.affiliation))=lower(normalize(%s))
        AND NOT EXISTS (SELECT 1 FROM local_members l WHERE
           (l.org_id,l.site_id,l.user_id)=(a.org_id,a.site_id,a.user_id) AND NOT l.retired)
        FOR UPDATE OF e""",
        (
            *key,
            t.cfg.mac("local-ticket", member.link_code.encode()),
            now,
            now,
            member.name,
            member.affiliation,
        ),
    ).fetchone()
    if not ticket:
        t.conn.execute(
            """UPDATE enrollment_tickets SET local_attempts=local_attempts+1
            WHERE org_id=%s AND site_id=%s AND device_id=%s AND expires_at>now() AND local_attempts<5""",
            key,
        )
        t.audit("local.ticket_rejected", t.actor)
        return None
    user = ticket["user_id"]
    t.conn.execute(
        """DELETE FROM enrollment_tickets WHERE org_id=%s AND site_id=%s AND device_id=%s AND user_id=%s""",
        (*key, user),
    )
    t.conn.execute(
        """INSERT INTO local_members(org_id,site_id,device_id,local_id,user_id,agreed_at,expires_at,created_here)
        VALUES(%s,%s,%s,%s,%s,%s,%s,false)""",
        (*key, member.id, user, member.agreed, member.expires),
    )
    t.audit("local.linked", user)
    return resolve(t, member.id)


def add(t: Terminal, member: Member):
    # Only a new site membership may be inserted. Never attach by name, overwrite
    # an administrator edit, re-enable a user or extend a previous consent.
    if t.conn.execute(
        """SELECT 1 FROM users u JOIN access_permissions a
         ON (a.org_id,a.user_id)=(u.org_id,u.id) WHERE u.org_id=%s AND a.site_id=%s
         AND lower(normalize(u.name))=lower(normalize(%s)) AND lower(normalize(u.affiliation))=lower(normalize(%s)) LIMIT 1""",
        (t.org, t.site, member.name, member.affiliation),
    ).fetchone():
        return None
    user = uuid4()
    t.conn.execute("SELECT set_config('fp.registration',%s,true)", (str(user),))
    t.conn.execute(
        """INSERT INTO users(org_id,id,name,affiliation,employee_no)
      VALUES(%s,%s,%s,%s,%s)""",
        (t.org, user, member.name, member.affiliation, "FP-" + user.hex[:16].upper()),
    )
    t.conn.execute("SELECT set_config('fp.registration','',true)")
    t.conn.execute(
        """INSERT INTO access_permissions(org_id,site_id,user_id,enabled,starts,ends,service_only)
       VALUES(%s,%s,%s,true,%s,%s,true)""",
        (t.org, t.site, user, member.registered, member.expires),
    )
    t.conn.execute(
        """INSERT INTO local_members(org_id,site_id,device_id,local_id,user_id,agreed_at,expires_at)
       VALUES(%s,%s,%s,%s,%s,%s,%s)""",
        (t.org, t.site, t.actor, member.id, user, member.agreed, member.expires),
    )
    t.audit("local.registered", user)
    return resolve(t, member.id)


def retire(t: Terminal, ref: UUID):
    row = resolve(t, ref)
    if not row or row["retired"]:
        return
    params = (t.org, t.site, row["user_id"])
    t.conn.execute(
        """UPDATE local_members SET retired=true WHERE org_id=%s AND site_id=%s AND user_id=%s
        AND device_id=%s AND local_id=%s""",
        (*params, t.actor, ref),
    )
    # Detach only the membership created by this device. Leave unrelated sites
    # and separately authorized access records under administrator control.
    if row["created_here"] and row["service_only"]:
        detached = t.conn.execute(
            """DELETE FROM access_permissions WHERE org_id=%s AND site_id=%s
            AND user_id=%s AND service_only AND basis IS NULL RETURNING user_id""",
            params,
        ).fetchone()
        if detached:
            # Check all memberships, including those invisible at the terminal site.
            # The target is the server-generated ID resolved under the site policy.
            bind(t.conn, t.org)
            t.conn.execute(
                """DELETE FROM users u WHERE u.org_id=%s AND u.id=%s
                AND NOT EXISTS (SELECT 1 FROM access_permissions a
                WHERE (a.org_id,a.user_id)=(u.org_id,u.id))""",
                (t.org, detached["user_id"]),
            )
            bind(t.conn, t.org, t.site)
    t.audit("local.retired", row["user_id"])


def usable(row, now):
    return bool(
        row
        and not row["retired"]
        and row["enabled"]
        and row["active"]
        and row["starts"] <= now < min(row["ends"], row["expires_at"])
    )


def token_for(t: Terminal, ref: UUID, entry: CheckIn, checked_at: int) -> str:
    # This authenticates a recent site authorization, not facial evidence.
    fields = [str(t.org), str(t.site), str(t.actor), str(ref), entry.at, entry.method, checked_at]
    return t.cfg.mac("attendance-confirmation", canonical(fields)).hex()


def heartbeat(t: Terminal) -> dict:
    return dict(
        revision=t.row["local_revision"],
        site=t.workplace_row["name"],
        offline_seconds=t.workplace_row["offline_seconds"],
    )


def confirm_online(t: Terminal, event: Confirmation, now: int) -> SignedReply:
    if not (
        0 <= now - event.checked_at <= 30
        and abs(event.at - event.checked_at) <= 30
        and hmac.compare_digest(event.token, token_for(t, event.id, event, event.checked_at))
    ):
        raise HTTPException(403, "최근 출석 확인 내역이 필요합니다")
    row = resolve(t, event.id)
    if not usable(row, now) or not usable(row, event.at):
        return t.reply("disabled", id=str(event.id), **heartbeat(t))
    result = record_visit(
        t,
        t.site,
        row["user_id"],
        "attendance",
        event.at,
        event=uuid5(t.actor, f"{event.id}/{event.at}"),
        offline=False,
        source="local_face" if event.method == "face" else "local_operator",
    )
    if result == "attended":
        t.audit("local.attended", row["user_id"])
    return t.reply(
        "stored",
        id=str(event.id),
        results=[result],
        until=min(row["ends"], row["expires_at"]),
        **heartbeat(t),
    )


@router.post("/local-sync", response_model=SignedReply)
def local_sync(data: LocalSync, t: Terminal = Depends(terminal)):
    if not t.row["local_sync"] or t.row["purpose"] != "attendance":
        raise HTTPException(403, "이 단말은 로컬 출석 동기화 대상이 아닙니다")
    if data.propose and len(data.check) != 1:
        raise HTTPException(422, "출석 확인은 사용자 한 명을 지정하세요")
    if (
        sum(
            [
                data.member is not None,
                data.retire is not None,
                bool(data.check),
                data.confirm is not None,
            ]
        )
        > 1
    ):
        raise HTTPException(422, "동기화 종류를 확인하세요")
    now = epoch()
    t.conn.execute(
        """UPDATE devices SET last_seen=now(),app_version=%s,model_version='SFace INT8',
       health=%s,memory_mb=%s WHERE org_id=%s AND id=%s""",
        (data.app_version, data.health, data.memory_mb, t.org, t.actor),
    )
    t.conn.execute(
        """DELETE FROM request_nonces WHERE org_id=%s AND device_id=%s
        AND received_at<now()-interval '5 minutes'""",
        (t.org, t.actor),
    )
    if t.row["state"] == "wipe":
        return t.reply("wipe")
    if (
        not t.contract.has("face")
        or t.row["state"] != "paired"
        or not t.workplace_row["enabled"]
        or t.workplace_row["deleted_at"]
    ):
        return t.reply("blocked")
    if (data.confirm and data.confirm.method == "operator") or (
        data.propose and data.propose.method == "operator"
    ):
        t.contract.require("manual")
    if data.confirm:
        return confirm_online(t, data.confirm, now)
    if data.retire:
        retire(t, data.retire)
        return t.reply("retired", id=str(data.retire))
    m = data.member
    if m:
        if m.entries:
            t.contract.require("offline")
        if any(entry.method == "operator" for entry in m.entries):
            t.contract.require("manual")
        row = resolve(t, m.id)
        if not row:
            row = redeem(t, m, now) if m.link_code is not None else add(t, m)
            if not row:
                return t.reply("conflict", id=str(m.id))
        if not usable(row, now) or m.expires != row["expires_at"] or m.agreed != row["agreed_at"]:
            return t.reply("disabled", id=str(m.id))
        results = []
        for entry in m.entries:
            if not row["starts"] <= entry.at < row["ends"]:
                results.append("out_of_period")
                continue
            event = uuid5(t.actor, f"{m.id}/{entry.at}")
            results.append(
                record_visit(
                    t,
                    t.site,
                    row["user_id"],
                    "attendance",
                    entry.at,
                    event=event,
                    offline=True,
                    source="local_face" if entry.method == "face" else "local_operator",
                )
            )
        if "attended" in results:
            t.audit("local.attended", row["user_id"])
        return t.reply(
            "stored", id=str(m.id), results=results, until=min(row["ends"], row["expires_at"])
        )
    if data.check:
        links = t.conn.execute(
            """SELECT l.local_id,u.name,u.affiliation,l.expires_at,u.enabled AS active,
          p.enabled,p.starts,p.ends,l.retired,v.moment AS attended
          FROM local_members l LEFT JOIN users u ON (u.org_id,u.id)=(l.org_id,l.user_id)
          LEFT JOIN access_permissions p ON (p.org_id,p.site_id,p.user_id)=(l.org_id,l.site_id,l.user_id)
          LEFT JOIN active_visits v ON (v.org_id,v.site_id,v.user_id)=(l.org_id,l.site_id,l.user_id)
           AND v.day=%s AND v.purpose='attendance'
          WHERE l.org_id=%s AND l.site_id=%s AND l.device_id=%s AND l.local_id=ANY(%s)""",
            (datetime.fromtimestamp(now, KST).date(), t.org, t.site, t.actor, data.check),
        ).fetchall()
        confirmation = {}
        attempt = data.propose
        if (
            attempt
            and len(links) == 1
            and usable(links[0], now)
            and usable(links[0], attempt.at)
            and links[0]["attended"] is None
            and abs(attempt.at - now) <= 30
            and datetime.fromtimestamp(attempt.at, KST).date()
            == datetime.fromtimestamp(now, KST).date()
        ):
            ref = links[0]["local_id"]
            confirmation["confirmation"] = dict(
                id=str(ref),
                at=attempt.at,
                method=attempt.method,
                checked_at=now,
                token=token_for(t, ref, attempt, now),
            )
        return t.reply(
            "members",
            **heartbeat(t),
            **confirmation,
            members=[
                {
                    "id": str(r["local_id"]),
                    "active": usable(r, now),
                    "retired": r["retired"] or now >= r["expires_at"],
                    **(
                        {
                            "name": r["name"],
                            "affiliation": r["affiliation"],
                            "until": min(r["ends"], r["expires_at"]),
                            "attended": r["attended"],
                        }
                        if usable(r, now)
                        else {}
                    ),
                }
                for r in links
            ],
        )
    return t.reply("connected", **heartbeat(t))
