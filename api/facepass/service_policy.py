"""Validated organization defaults shared by the public, kiosk and staff views."""

from typing import Annotated, Literal

from pydantic import Field, StrictBool, StringConstraints, model_validator

from .schema import Data

Name = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=28, pattern=r"^[^\x00-\x1f\x7f]+$"
    ),
]
Age = Annotated[int, Field(strict=True, ge=0, le=150)]
Minute = Annotated[int, Field(strict=True, ge=0, le=1440)]
RoomMinutes = Literal[15, 30, 60]
DEFAULT_LIMITS = (7, 13, 16, 19, 24)


class Shift(Data):
    start: Minute
    end: Minute


def schedule():
    return [Shift(start=540, end=1260) for _ in range(5)] + [Shift(start=540, end=1080), None]


class Operations(Data):
    # Only a platform operator can change these defaults. The organization
    # continues to own per-space capacity, duration, classification and closures.
    area: Name = "관내"
    guardian_age: int = Field(default=14, strict=True, ge=14, le=19)
    pending_days: int = Field(default=30, strict=True, ge=1, le=30)
    face_sharing: StrictBool = False
    number_lookup: StrictBool = True
    birth_lookup: StrictBool = True
    weekly: list[Shift | None] = Field(default_factory=schedule, min_length=7, max_length=7)
    interval: RoomMinutes = 60
    facility_intervals: list[RoomMinutes] = Field(default_factory=list, max_length=3)
    advance_days: int = Field(default=30, strict=True, ge=0, le=365)
    same_day: StrictBool = True
    notice: Minute = 0
    cutoff: int = Field(default=1440, strict=True, ge=1, le=1440)
    cancel_notice: Minute = 0
    early_minutes: int = Field(default=30, strict=True, ge=0, le=1440)
    release_minutes: int = Field(default=10, strict=True, ge=1, le=1440)
    party_limit: int = Field(default=501, strict=True, ge=2, le=501)
    walk_min: Age = 0
    walk_max: Age = 150
    walk_hours: int = Field(default=24, strict=True, ge=1, le=24)
    free_current: int = Field(default=0, strict=True, ge=0, le=24)
    age_limits: tuple[Age, Age, Age, Age, Age] = DEFAULT_LIMITS
    facility_title: Name = "시설 이용"
    program_title: Name = "프로그램"
    room_title: Name = "공간 이용"
    equipment_title: Name = "물품 대여"
    signup_title: Name = "회원가입"
    report_format: Literal["general", "center"] = "general"

    @model_validator(mode="after")
    def valid(self):
        if not self.same_day and not self.advance_days:
            raise ValueError("당일 예약을 받지 않으면 사전 예약 기간을 설정해 주세요.")
        if len(self.facility_intervals) != len(set(self.facility_intervals)):
            raise ValueError("허용할 시간 단위가 중복되었습니다.")
        longest = max([self.interval, *self.facility_intervals])
        if not any(self.weekly) or any(s and s.end - s.start < longest for s in self.weekly):
            raise ValueError("운영 요일을 선택하고 예약 단위 이상으로 시간을 지정해 주세요.")
        if self.walk_min > self.walk_max:
            raise ValueError("현장 이용 연령 범위를 확인해 주세요.")
        if list(self.age_limits) != sorted(set(self.age_limits)) or self.age_limits[-1] >= 150:
            raise ValueError("실적 연령 구간은 낮은 나이부터 겹치지 않게 설정하세요.")
        if self.report_format == "center" and self.age_limits != DEFAULT_LIMITS:
            raise ValueError(
                "센터 지정 양식은 기본 연령 구간을 사용합니다. 구간을 변경하려면 일반 양식을 선택하세요."
            )
        if self.facility_title == self.program_title or self.room_title == self.equipment_title:
            raise ValueError("화면에 함께 표시하는 메뉴는 서로 다른 이름을 사용하세요.")
        return self


# A reusable preset. The runtime never compares a tenant id, domain or name.
YOUTH_PRESET = Operations(
    area="중구", walk_min=9, walk_max=24, walk_hours=2, free_current=1, report_format="center"
)
