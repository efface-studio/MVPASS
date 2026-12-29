"""Room rosters supplement the applicant, never an attendance or login claim."""

from collections import Counter
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import Field, StrictBool, StringConstraints, model_validator

from .db import Scope
from .schema import Data

Role = Literal["adult", "youth", "leader"]
Attribute = Literal["name", "phone", "band"]
AgeBand = Literal["under7", "7-12", "13-15", "16-18", "19-24", "25+"]
RoleFields = Annotated[list[Attribute], Field(max_length=3)]
Code = Annotated[str, StringConstraints(pattern=r"^[0-9]{12}$")]
ROLES: dict[Role, str] = {"adult": "일반", "youth": "청소년", "leader": "인솔자"}
BANDS: dict[AgeBand, str] = {
    "under7": "7세 미만",
    "7-12": "7~12세",
    "13-15": "13~15세",
    "16-18": "16~18세",
    "19-24": "19~24세",
    "25+": "25세 이상",
}
NOTICE = "room-party-v1"
MAX_COMPANIONS = 100


class Policy(Data):
    mode: Literal["simple", "members", "mixed"]
    maximum: int = Field(default=MAX_COMPANIONS, ge=1, le=MAX_COMPANIONS, strict=True)
    adult: RoleFields = Field(default_factory=lambda: ["name"])
    youth: RoleFields = Field(default_factory=lambda: ["band"])
    leader: RoleFields = Field(default_factory=lambda: ["name", "phone"])
    youth_per_leader: int = Field(default=0, ge=0, le=MAX_COMPANIONS, strict=True)
    member_leaders: StrictBool = False
    count_quota: StrictBool = False
    block_overlap: StrictBool = True
    change_notice: int = Field(default=0, ge=0, le=525600, strict=True)
    allow_updates: StrictBool = False

    @model_validator(mode="after")
    def validate_options(self):
        if self.mode == "simple" and (self.member_leaders or self.count_quota):
            raise ValueError("회원 확인을 받을 때만 회원 자격과 개인 한도를 적용할 수 있습니다.")
        if not self.allow_updates and self.change_notice:
            raise ValueError("명단 변경을 허용할 때 마감 시간을 설정하세요.")
        for fields in (self.adult, self.youth, self.leader):
            if len(set(fields)) != len(fields):
                raise ValueError("같은 항목을 한 번만 선택하세요.")
        return self

    def fields(self, role: Role):
        return {"adult": self.adult, "youth": self.youth, "leader": self.leader}[role]

    def methods(self, role: Role) -> list[str]:
        if self.mode == "members" or (self.member_leaders and role == "leader"):
            return ["member"]
        return ["guest", "member"] if self.mode == "mixed" else ["guest"]

    def require_available(self, ctx: Scope):
        if self.mode != "simple":
            ctx.contract.require("member")


class Entry(Data):
    role: Role
    code: Code | None = Field(default=None, repr=False)
    name: str | None = Field(
        default=None, min_length=1, max_length=64, pattern=r"^[^\x00-\x1f\x7f]+$", repr=False
    )
    phone: str | None = Field(default=None, pattern=r"^0[0-9]{8,10}$", repr=False)
    band: AgeBand | None = None

    def check(self, policy: Policy):
        method = "member" if self.code else "guest"
        if method not in policy.methods(self.role):
            raise HTTPException(422, "동반자의 참여 방법을 확인해 주세요.")
        if self.name and not self.name.strip():
            raise HTTPException(422, "동반자 이름을 입력해 주세요.")
        supplied = {key for key in ("name", "phone", "band") if getattr(self, key) is not None}
        required = set() if self.code else set(policy.fields(self.role))
        if supplied != required:
            raise HTTPException(422, "동반자별 필수 항목만 입력해 주세요.")


class Roster(Data):
    entries: list[Entry] = Field(min_length=1, max_length=MAX_COMPANIONS, repr=False)
    confirmed: StrictBool


class Consent(Data):
    resource_id: UUID
    role: Role
    agree: StrictBool
    count_quota: StrictBool


def validate(policy: Policy | None, roster: Roster | None, quantity: int):
    if not policy or quantity == 1:
        if roster is not None:
            raise HTTPException(422, "이 신청에는 동반자 정보를 입력하지 않습니다.")
        return
    if quantity > policy.maximum + 1:
        raise HTTPException(422, f"동반자는 최대 {policy.maximum}명까지 신청할 수 있습니다.")
    if not roster or len(roster.entries) != quantity - 1:
        raise HTTPException(422, "신청자를 제외한 동반자 수를 확인해 주세요.")
    if not roster.confirmed:
        raise HTTPException(422, "동반자에게 정보 제공을 허락받았는지 확인해 주세요.")
    for entry in roster.entries:
        entry.check(policy)
    codes = [item.code for item in roster.entries if item.code]
    if len(set(codes)) != len(codes):
        raise HTTPException(422, "같은 참여 번호가 두 번 입력되었습니다.")
    counts = Counter(entry.role for entry in roster.entries)
    if policy.youth_per_leader and counts["youth"] > policy.youth_per_leader * counts["leader"]:
        needed = (counts["youth"] + policy.youth_per_leader - 1) // policy.youth_per_leader
        raise HTTPException(
            422, f"청소년 {counts['youth']}명에는 동반 인솔자 {needed}명 이상이 필요합니다."
        )
