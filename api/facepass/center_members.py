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

CENTER = "youth_center"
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
    consent: Literal["self", "guardian"]
    notice: Literal["center-members-v1"]
    guardian: Guardian | None = None

    @field_validator("birth")
    @classmethod
    def valid_birth(cls, value: str):
        return birthday(value).isoformat()

    def requires_review(self, now: int) -> bool:
        child = age(birthday(self.birth), today(now)) < 14
        if child:
            if self.consent != "guardian" or not self.guardian or not self.guardian.agreed:
                raise HTTPException(422, "만 14세 미만은 법정대리인의 동의가 필요합니다.")
        elif self.consent != "self" or self.guardian is not None:
            raise HTTPException(
                422, "만 14세 이상은 이용자 본인이 개인정보 수집·이용에 동의해 주세요."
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


def allocate(ctx: Scope, site: UUID, person: UUID, name: str, now: int):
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


def activate(
    ctx: Scope, site: UUID, account: UUID, info: dict, *, evidence: Evidence | None = None
):
    ctx.contract.require(CENTER, "member", "people")
    now = epoch()
    if not info.get("center") or not info.get("agreed_at"):
        raise HTTPException(409, "연령별 동의가 포함된 가입 신청이 필요합니다.")
    profile = Profile.model_validate(info["center"])
    child = profile.requires_review(info["agreed_at"])
    if child != (evidence is not None) or (evidence and not evidence.verified):
        raise HTTPException(422, "법정대리인 동의 증빙을 확인해 주세요.")
    person = uuid4()
    number = allocate(ctx, site, person, info["name"], now)
    if not ctx.conn.execute(
        """UPDATE web_members SET user_id=%s, request_box=NULL
        WHERE org_id=%s AND site_id=%s AND id=%s AND user_id IS NULL""",
        (person, ctx.org, site, account),
    ).rowcount:
        raise HTTPException(409, "이미 처리된 가입입니다.")
    details = {**info["center"], "agreed_at": info["agreed_at"], "channel": info["channel"]}
    if evidence:
        details.update(evidence=evidence.model_dump(), verified_by=str(ctx.actor), verified_at=now)
    nonce = os.urandom(12)
    box = nonce + cipher(ctx, site).encrypt(nonce, canonical(details), person.bytes)
    ctx.conn.execute(
        """INSERT INTO center_profiles(org_id,site_id,user_id,account_id,number,lookup,detail_box,joined_at)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            ctx.org,
            site,
            person,
            account,
            number,
            lookup_key(ctx, site, info["name"], profile.birth),
            box,
            now,
        ),
    )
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
    row = profile_row(ctx, ctx.site, ctx.actor)
    details = unpack(ctx, row)
    return {
        "number": row["number"],
        "joined_at": row["joined_at"],
        **{
            k: details[k]
            for k in ("birth", "gender", "resident", "consent", "agreed_at", "notice", "channel")
        },
        "verified_at": details.get("verified_at"),
    }


def protect_update(ctx: Scope, person: UUID, name: str, number: str):
    row = ctx.conn.execute(
        "SELECT * FROM center_profiles WHERE org_id=%s AND user_id=%s FOR UPDATE", (ctx.org, person)
    ).fetchone()
    if not row:
        return
    if number != row["number"]:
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
    profile_row(ctx, site, person)
    now = epoch()
    ctx.conn.execute(
        """UPDATE applications SET state='canceled', updated_at=%s, contact_box=NULL
           WHERE org_id=%s AND site_id=%s AND kind='room' AND member_user=%s
           AND state IN ('pending','approved') AND ends>%s""",
        (now, ctx.org, site, person, now),
    )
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
