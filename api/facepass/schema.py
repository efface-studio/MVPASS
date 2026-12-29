import unicodedata
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from .tenant_address import address

Label = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=80, pattern=r"^[^\x00-\x1f\x7f]+$"
    ),
]
Code = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9._-]{1,64}$")]
Digest = Annotated[str, StringConstraints(pattern="^[0-9a-f]{64}$")]
Stamp = Annotated[int, Field(ge=0, le=253402268399, strict=True)]
Probability = Annotated[float, Field(ge=0, le=1)]
Similarity = Annotated[float, Field(ge=-1, le=1)]


class Data(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_max_length=65536)


MIN_PASSWORD_LENGTH = 8


def valid_password(login: str, password: str) -> bool:
    return (
        MIN_PASSWORD_LENGTH <= len(password.strip()) <= len(password) <= 256 and password != login
    )


class Login(Data):
    organization: Code
    login: Code
    password: str = Field(min_length=1, max_length=256, repr=False)
    auto_login: bool = Field(default=True, strict=True)


class Site(Data):
    name: Label
    location: str = Field(default="", max_length=120)
    enabled: bool = True
    offline_seconds: int = Field(default=0, ge=0, le=86400)
    model_version: Code | None = None


class Person(Data):
    name: Label
    employee_no: Code
    affiliation: Label | Literal[""] = ""
    enabled: bool = True


class Permission(Data):
    enabled: bool
    service_only: bool | None = None
    starts: Stamp
    ends: Stamp

    @model_validator(mode="after")
    def validate_interval(self) -> Self:
        if self.starts >= self.ends:
            raise ValueError("시작과 종료 시각을 확인하세요")
        return self


FieldKey = Annotated[str, StringConstraints(pattern=r"^f_[a-z0-9_]{1,32}$")]


class FormAnswers(Data):
    revision: int = Field(default=0, ge=0, le=2147483647, strict=True)
    answers: dict[FieldKey, str] = Field(default_factory=dict, max_length=12, repr=False)


class MemberCredentials(Data):
    login: Code
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=256, repr=False)

    @model_validator(mode="after")
    def check_password(self) -> Self:
        if not valid_password(self.login.lower(), self.password) or self.password == self.login:
            raise ValueError("비밀번호는 아이디와 다르게 8자 이상 입력해 주세요.")
        return self


class NewPerson(Person):
    member: MemberCredentials | None = Field(default=None, repr=False)
    form: FormAnswers = Field(default_factory=FormAnswers)
    site_id: UUID
    permission: Permission


class DeviceTarget(Data):
    device_id: UUID


class Ticket(DeviceTarget):
    share_org: bool = Field(default=False, strict=True)
    basis: Literal["consent"]
    basis_ref: Label


DevicePlatform = Literal["android", "ipados", "ios", "windows"]


class NewDevice(Data):
    purpose: Literal["attendance", "reservation", "access"] = "attendance"
    name: Label
    site_id: UUID
    platform: DevicePlatform

    @model_validator(mode="after")
    def supported_purpose(self) -> Self:
        if self.platform == "windows" and self.purpose != "attendance":
            raise ValueError("Windows 단말은 출석 체크와 현장 접수를 지원합니다.")
        return self


class KioskAccount(Data):
    login: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{1,31}$")
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=256, repr=False)


class NewKiosk(NewDevice):
    account: KioskAccount


class KioskReplacement(KioskAccount):
    platform: DevicePlatform


class KioskLogin(Data):
    client: Literal["moveface"] | None = None
    login: str = Field(pattern=r"^[a-z0-9가-힣-]{1,63}\.[a-z0-9][a-z0-9_-]{1,31}$")
    password: str = Field(min_length=1, max_length=256, repr=False)
    platform: DevicePlatform

    @field_validator("login", mode="before")
    @classmethod
    def compose_hangul(cls, value: object) -> object:
        # A pasted label can contain up to three Jamo per Hangul syllable.
        if isinstance(value, str) and len(value) <= 63 * 3 + 1 + 32:
            return unicodedata.normalize("NFC", value)
        return value

    @field_validator("login")
    @classmethod
    def canonical_login(cls, value: str) -> str:
        # Both spellings must reach the very same tenant, account and rate limit.
        label, suffix = value.split(".")
        return f"{address(label)}.{suffix}"


class HelpRequest(Data):
    language: Literal["ko", "zh", "ja", "en"]


class HelpUpdate(Data):
    id: UUID
    action: Literal["accept", "complete"]


HELP_LIFETIME = 300


class DeviceCommand(Data):
    command: Literal["block", "resume", "wipe", "reissue"]


class Signed(Data):
    payload: str
    signature: str = Field(max_length=160)


class SignedReply(Signed):
    # Large signed roster and artifact envelopes, separate from incoming approval limits.
    payload: str = Field(max_length=48 * 1024 * 1024)


class Point(Data):
    x: float = Field(ge=0, le=111)
    y: float = Field(ge=0, le=111)


class Profile(Data):
    version: Code
    embedding_hash: Digest
    pad_hash: Digest
    similarity: float = Field(gt=0, lt=1)
    margin: float = Field(gt=0, le=2)
    pad_min: float = Field(gt=0, le=1)
    consistency: float = Field(gt=0, lt=1)
    frames: int = Field(ge=2, le=12)
    min_span_ms: int = Field(gt=0)
    max_gap_ms: int = Field(ge=1, le=3000)
    max_drift: float = Field(gt=0, le=1)
    min_face: Probability
    max_face: Probability
    max_offset: float = Field(gt=0, le=0.5)
    min_luma: float = Field(ge=0)
    max_luma: float = Field(le=255)
    min_sharpness: float = Field(gt=0)
    max_residual: float = Field(gt=0, lt=1)
    front_yaw: float = Field(ge=0)
    side_yaw: float = Field(lt=90)
    max_people: int = Field(ge=1, le=10000)
    points: list[Point] = Field(min_length=5, max_length=5)

    @model_validator(mode="after")
    def validate_profile(self) -> Self:
        if (
            self.min_span_ms > (self.frames - 1) * self.max_gap_ms
            or not 0 < self.min_face < self.max_face
            or self.min_luma >= self.max_luma
            or self.front_yaw >= self.side_yaw
            or self.embedding_hash == self.pad_hash
            or self.points[0].x >= self.points[1].x
            or self.points[3].x >= self.points[4].x
        ):
            raise ValueError("모델 형식이 잘못되었습니다")
        return self


class Approval(Data):
    org_id: UUID
    issued_at: Stamp
    expires_at: Stamp
    evidence_hash: Digest


class Release(Approval):
    kind: Literal["model"]
    license_ref: Label
    profile: Profile


class Integrity(Approval):
    kind: Literal["integrity"]
    device_id: UUID
    public_key_hash: Digest
    platform: Literal["android", "ipados", "ios"]
    app_version: Code
    version: Code
    verified_boot: Literal[True]
    hardware_key: Literal[True]
    camera_verified: Literal[True]


class Pair(Data):
    client: Literal["moveface"] | None = None
    public_key: str = Field(max_length=100)
    code: str = Field(min_length=24, max_length=128)
    platform: DevicePlatform


class Sync(Data):
    face_camera: Literal["depth", "rgb_challenge_v1", "unavailable"] | None = None
    ipad_depth: bool | None = Field(default=None, strict=True)
    revision: int = Field(ge=0, le=2**63 - 1)
    app_version: Code
    model_version: Code | None = None
    health: Literal["ok", "thermal", "camera", "memory", "standby"]
    memory_mb: int = Field(ge=0, le=1048576)


class Artifact(Data):
    version: Code
    kind: Literal["embedding", "pad"]


class Shot(Data):
    vector: str = Field(min_length=684, max_length=684)
    yaw: float = Field(ge=-90, le=90)
    live: Probability
    span_ms: int = Field(ge=1, le=33000)


class Enroll(Data):
    ticket: str = Field(pattern=r"^[0-9]{10}$")
    version: Code
    revision: int = Field(ge=1, le=2**63 - 1)
    shots: list[Shot] = Field(min_length=3, max_length=3)


class Attempt(Data):
    id: UUID
    at: Stamp
    lease_id: UUID
    revision: int = Field(ge=1, le=2**63 - 1)
    version: Code
    reason: Literal[
        "candidate", "spoof", "unknown", "ambiguous", "forbidden", "quality", "multiple"
    ]
    mode: Literal["online", "offline"]
    user_id: UUID | None = None
    score: Similarity | None = None
    next: Similarity | None = None
    live: Probability | None = None
    span_ms: int | None = Field(default=None, gt=0, le=33000)

    @model_validator(mode="after")
    def validate_candidate(self) -> Self:
        if self.reason == "candidate":
            if None in (self.user_id, self.live, self.span_ms, self.score):
                raise ValueError("판정 근거가 누락되었습니다")
        elif self.user_id is not None:
            raise ValueError("인식 실패 시 사용자 식별자를 저장하지 않습니다")
        return self


class History(Data):
    events: list[Attempt] = Field(min_length=1, max_length=32)
