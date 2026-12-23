"""Opt-in youth center enrollment. No document image or raw birthday in lookup indexes."""

import json
import os
import re
import secrets
from datetime import date, datetime
from typing import Literal
from unicodedata import normalize
from uuid import UUID, uuid4

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from pydantic import Field, field_validator

from .db import Scope, needed
from .forms import store_signup
from .resource_policy import KST
from .schema import Data, Label
from .security import canonical, epoch

CENTER = "member_profile"
NOTICE = "center-members-v1"
# Access remains service-only until withdrawal/revocation. This is the upper
# bound used by Stamp, not a retention period or biometric consent.
OPEN_END = 253402268399


def today(at: int) -> date:
    return datetime.fromtimestamp(at, KST).date()


def age(birth: date, on: date) -> int:
    return on.year - birth.year - ((on.month, on.day) < (birth.month, birth.day))


def person_name(value: str) -> str:
    name = normalize("NFC", value.strip())
    if (
        not 1 <= len(name) <= 80
        or not any(c.isalpha() for c in name)
        or not all(c.isalpha() or c in " ·.-'’" for c in name)
    ):
        raise ValueError("이름은 문자로 입력해 주세요.")
    return name


def birthday(value: str) -> date:
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("생년월일 형식을 확인해 주세요.")
    birth = date.fromisoformat(value)
    if not date(1900, 1, 1) <= birth <= today(epoch()):
        raise ValueError("실제 이용자의 생년월일을 확인해 주세요.")
    return birth


class Guardian(Data):
    name: Label
    relationship: Label
    agreed: bool = Field(strict=True)

    @field_validator("name")
    @classmethod
    def valid_name(cls, value: str):
        return person_name(value)

    @field_validator("relationship")
    @classmethod
    def valid_relationship(cls, value: str):
        if not any(c.isalpha() for c in value) or any(c.isdigit() for c in value):
            raise ValueError("법정대리인과의 관계를 확인해 주세요.")
        return value


class Profile(Data):
    birth: str
    gender: Literal["남", "여"]
    resident: bool = Field(strict=True)
    area: Label
    pending_days: int = Field(strict=True, ge=1, le=30)
    consent: Literal["self", "guardian"]
    notice: Literal["center-members-v1"]
    guardian: Guardian | None = None

    @field_validator("birth")
    @classmethod
    def valid_birth(cls, value: str):
        return birthday(value).isoformat()

    def requires_review(self, now: int, guardian_age: int = 14) -> bool:
        child = age(birthday(self.birth), today(now)) < guardian_age
        if child:
            if self.consent != "guardian" or not self.guardian or not self.guardian.agreed:
                raise HTTPException(
                    422, f"만 {guardian_age}세 미만은 법정대리인의 동의가 필요합니다."
                )
        elif self.consent != "self" or self.guardian is not None:
            raise HTTPException(
                422, f"만 {guardian_age}세 이상은 이용자 본인이 개인정보 수집·이용에 동의해 주세요."
            )
        return child


class Evidence(Data):
    verified: bool = Field(strict=True)
    method: Literal["signed_form", "verified_electronic"]
    reference: str = Field(pattern=r"^[가-힣a-zA-Z0-9._/-]{2,64}$", repr=False)

    @field_validator("reference")
    @classmethod
    def no_personal_identifiers(cls, value: str):
        if re.search(r"[0-9]{10,}", re.sub(r"[-./_]", "", value)):
            raise ValueError("연락처나 주민등록번호 대신 증빙 관리번호를 입력해 주세요.")
        return value


def lookup_key(ctx: Scope, site: UUID, name: str, birth: str):
    return ctx.cfg.mac(
        f"center-lookup/v1/{ctx.org}/{site}", canonical([person_name(name).casefold(), birth])
    )


def cipher(ctx: Scope, site: UUID):
    return AESGCM(ctx.cfg.derive(f"center-profile/v1/{ctx.org}/{site}"))


def unpack(ctx: Scope, row: dict):
    box = row["detail_box"]
    return json.loads(cipher(ctx, row["site_id"]).decrypt(box[:12], box[12:], row["user_id"].bytes))


def allocate(ctx: Scope, site: UUID, person: UUID, name: str, now: int, *, linked=False):
    # Match the scoped registration policy used by kiosk registration. Never
    # relax the active tenant or let a caller provide a user ID or permissions.
    suffix = f"{today(now).year % 1000:03d}"
    for _ in range(64):
        prefix = f"{secrets.randbelow(100000):05d}"
        if not ctx.conn.execute(
            "INSERT INTO center_issued(org_id,prefix) VALUES (%s,%s) ON CONFLICT DO NOTHING",
            (ctx.org, prefix),
        ).rowcount:
            continue
        number = prefix + suffix
        if linked:
            if not ctx.conn.execute(
                "SELECT 1 FROM users WHERE org_id=%s AND employee_no=%s", (ctx.org, number)
            ).fetchone():
                return number
            continue
        ctx.conn.execute("SELECT set_config('fp.registration',%s,true)", (str(person),))
        created = ctx.conn.execute(
            """INSERT INTO users(org_id,id,name,employee_no) VALUES (%s,%s,%s,%s)
               ON CONFLICT DO NOTHING""",
            (ctx.org, person, name, number),
        ).rowcount
        ctx.conn.execute("SELECT set_config('fp.registration','',true)")
        if created:
            ctx.conn.execute(
                """INSERT INTO access_permissions(org_id,site_id,user_id,enabled,starts,ends,service_only)
                   VALUES (%s,%s,%s,true,%s,%s,true)""",
                (ctx.org, site, person, now, OPEN_END),
            )
            return number
    raise HTTPException(409, "회원번호를 발급하지 못했습니다. 다시 시도해 주세요.")


def consent(ctx: Scope, profile: Profile, now: int, channel: str):
    rules = ctx.contract.operations
    if profile.area != rules.area or profile.pending_days != rules.pending_days:
        raise HTTPException(409, "수집 항목이 변경되었습니다. 회원가입 화면을 다시 열어 주세요.")
    return {
        "center": profile.model_dump(),
        "agreed_at": now,
        "channel": channel,
        "guardian_age": rules.guardian_age,
    }


def activate(
    ctx: Scope, site: UUID, account: UUID, info: dict, *, evidence: Evidence | None = None
):
    ctx.contract.require(CENTER, "member", "people")
    now = epoch()
    if not info.get("center") or not info.get("agreed_at"):
        raise HTTPException(409, "연령별 동의가 포함된 가입 신청이 필요합니다.")
    profile = Profile.model_validate(info["center"])
    child = profile.requires_review(info["agreed_at"], info["guardian_age"])
    if child != (evidence is not None) or (evidence and not evidence.verified):
        raise HTTPException(422, "법정대리인 동의 증빙을 확인해 주세요.")
    linked = info.get("channel") == "existing"
    if linked:
        source = needed(
            ctx.conn.execute(
                """SELECT m.user_id,u.name FROM web_members m JOIN users u ON (m.org_id,m.user_id)=(u.org_id,u.id)
            WHERE m.org_id=%s AND m.site_id=%s AND m.id=%s AND u.enabled FOR UPDATE OF m,u""",
                (ctx.org, site, account),
            ).fetchone()
        )
        if (
            source["name"] != info["name"]
            or ctx.conn.execute(
                "SELECT 1 FROM center_profiles WHERE org_id=%s AND account_id=%s",
                (ctx.org, account),
            ).fetchone()
        ):
            raise HTTPException(409, "회원 정보가 변경되었습니다. 다시 확인해 주세요.")
        person = source["user_id"]
        ctx.conn.execute(
            "DELETE FROM center_pending WHERE org_id=%s AND site_id=%s AND account_id=%s",
            (ctx.org, site, account),
        )
    else:
        person = uuid4()
    number = allocate(ctx, site, person, info["name"], now, linked=linked)
    if (
        not linked
        and not ctx.conn.execute(
            """UPDATE web_members SET user_id=%s, request_box=NULL
        WHERE org_id=%s AND site_id=%s AND id=%s AND user_id IS NULL""",
            (person, ctx.org, site, account),
        ).rowcount
    ):
        raise HTTPException(409, "이미 처리된 가입입니다.")
    details = {
        **info["center"],
        "agreed_at": info["agreed_at"],
        "channel": info["channel"],
        "guardian_age": info["guardian_age"],
    }
    if evidence:
        details.update(evidence=evidence.model_dump(), verified_by=str(ctx.actor), verified_at=now)
    nonce = os.urandom(12)
    box = nonce + cipher(ctx, site).encrypt(nonce, canonical(details), person.bytes)
    ctx.conn.execute(
        """INSERT INTO center_profiles(org_id,site_id,user_id,account_id,number,lookup,detail_box,joined_at,linked)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            ctx.org,
            site,
            person,
            account,
            number,
            lookup_key(ctx, site, info["name"], profile.birth),
            box,
            now,
            linked,
        ),
    )
    if not linked:
        store_signup(ctx, site, person, info["answers"])
    ctx.audit("center.guardian_verified" if evidence else "center.member_joined", person, site)
    return {"id": person, "number": number, "state": "active"}


def profile_row(ctx: Scope, site: UUID, person: UUID):
    return needed(
        ctx.conn.execute(
            """SELECT * FROM center_profiles WHERE org_id=%s AND site_id=%s AND user_id=%s""",
            (ctx.org, site, person),
        ).fetchone()
    )


def for_member(ctx: Scope):
    row = ctx.conn.execute(
        "SELECT * FROM center_profiles WHERE org_id=%s AND site_id=%s AND user_id=%s",
        (ctx.org, ctx.site, ctx.actor),
    ).fetchone()
    if not row:
        pending = ctx.conn.execute(
            "SELECT 1 FROM center_pending WHERE org_id=%s AND site_id=%s AND account_id=%s AND expires_at>%s",
            (ctx.org, ctx.site, ctx.account, epoch()),
        ).fetchone()
        return {
            "state": "pending" if pending else "incomplete",
            "today": today(epoch()).isoformat(),
        }
    details = unpack(ctx, row)
    return {
        "number": row["number"],
        "joined_at": row["joined_at"],
        "area": details["area"],
        "linked": row["linked"],
        **{
            k: details[k]
            for k in ("birth", "gender", "resident", "consent", "agreed_at", "notice", "channel")
        },
        "verified_at": details.get("verified_at"),
    }


class Residency(Data):
    area: Label
    resident: bool = Field(strict=True)
    agree: bool = Field(strict=True)


def update_residency(ctx: Scope, data: Residency):
    ctx.contract.require(CENTER)
    if not data.agree or data.area != ctx.contract.operations.area:
        raise HTTPException(422, "현재 거주지 기준과 동의를 다시 확인해 주세요.")
    row = needed(
        ctx.conn.execute(
            "SELECT * FROM center_profiles WHERE org_id=%s AND site_id=%s AND user_id=%s FOR UPDATE",
            (ctx.org, ctx.site, ctx.actor),
        ).fetchone()
    )
    details = unpack(ctx, row)
    details.update(area=data.area, resident=data.resident, residence_updated=epoch())
    nonce = os.urandom(12)
    box = nonce + cipher(ctx, ctx.site).encrypt(nonce, canonical(details), ctx.actor.bytes)
    ctx.conn.execute(
        "UPDATE center_profiles SET detail_box=%s WHERE org_id=%s AND site_id=%s AND user_id=%s",
        (box, ctx.org, ctx.site, ctx.actor),
    )
    ctx.audit("center.residency_updated", ctx.actor, ctx.site)
    return for_member(ctx)


def protect_update(ctx: Scope, person: UUID, name: str, number: str):
    row = ctx.conn.execute(
        "SELECT * FROM center_profiles WHERE org_id=%s AND user_id=%s FOR UPDATE", (ctx.org, person)
    ).fetchone()
    if not row:
        return
    if not row["linked"] and number != row["number"]:
        raise HTTPException(409, "가입할 때 발급된 회원번호는 바꿀 수 없습니다.")
    try:
        key = lookup_key(ctx, row["site_id"], name, unpack(ctx, row)["birth"])
    except ValueError as exc:
        raise HTTPException(422, "회원 이름을 확인해 주세요.") from exc
    ctx.conn.execute(
        "UPDATE center_profiles SET lookup=%s WHERE org_id=%s AND site_id=%s AND user_id=%s",
        (key, ctx.org, row["site_id"], person),
    )


def withdraw(ctx: Scope, site: UUID, person: UUID):
    # Only profiles created by this enrollment path own their underlying user.
    profile = profile_row(ctx, site, person)
    now = epoch()
    ctx.conn.execute(
        """UPDATE applications SET state='canceled', updated_at=%s, contact_box=NULL
           WHERE org_id=%s AND site_id=%s AND kind='room' AND member_user=%s
           AND state IN ('pending','approved') AND ends>%s""",
        (now, ctx.org, site, person, now),
    )
    if profile["linked"]:
        # Signing out and removing the member login must never delete an
        # existing staff-managed identity or unrelated site permissions.
        ctx.conn.execute(
            "DELETE FROM web_members WHERE org_id=%s AND site_id=%s AND id=%s",
            (ctx.org, site, profile["account_id"]),
        )
        ctx.audit("center.withdrawn", person, site)
        return
    ctx.conn.execute(
        "UPDATE local_members SET retired=true WHERE org_id=%s AND user_id=%s", (ctx.org, person)
    )
    # Deleting the service profile cascades through access_permissions, account,
    # sessions, QR, terminal grants, answers and the encrypted profile.
    if not ctx.conn.execute(
        "DELETE FROM users WHERE org_id=%s AND id=%s", (ctx.org, person)
    ).rowcount:
        raise HTTPException(409, "현재 회원 상태를 확인해 주세요.")
    ctx.bump(site)
    ctx.audit("center.withdrawn", person, site)
