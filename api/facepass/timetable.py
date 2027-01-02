"""Korean-local opening hours and the time limits used by every intake channel."""

from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import Field, StrictBool, model_validator

from .resource_policy import KST, Minutes
from .schema import Data, Label

Interval = Literal[5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240]
Minute = Annotated[int, Field(ge=0, le=1440, strict=True)]


class Hours(Data):
    start: Minute
    end: Minute

    @model_validator(mode="after")
    def ordered(self):
        if self.start >= self.end:
            raise ValueError("종료 시각은 시작 시각보다 늦어야 합니다.")
        return self


class Block(Hours):
    day: date
    reason: Label | Literal[""] = ""


class Break(Hours):
    weekday: int = Field(ge=0, le=6, strict=True)
    first: date | None = None
    last: date | None = None
    exceptions: list[date] = Field(default_factory=list, max_length=100)

    def scheduled(self, day: date) -> bool:
        return (
            day.weekday() == self.weekday
            and (self.first is None or self.first <= day)
            and (self.last is None or day <= self.last)
        )

    @model_validator(mode="after")
    def check_period(self):
        if self.first and self.last:
            first_offset = (self.weekday - self.first.weekday()) % 7
            if (self.last - self.first).days < first_offset:
                raise ValueError("반복 기간에 지정한 요일이 한 번 이상 포함되어야 합니다.")
        if len(set(self.exceptions)) != len(self.exceptions):
            raise ValueError("같은 휴게 예외일을 두 번 지정할 수 없습니다.")
        if any(not self.scheduled(day) for day in self.exceptions):
            raise ValueError("반복 기간 안에서 지정한 요일에 해당하는 예외일을 선택하세요.")
        return self


class ExceptionDay(Data):
    day: date
    hours: Hours | None
    skip_breaks: StrictBool = True


class Closure(Data):
    first: date
    last: date
    reason: Label | Literal[""] = ""

    @model_validator(mode="after")
    def ordered(self):
        if self.first > self.last:
            raise ValueError("휴관 기간의 종료일을 확인해 주세요.")
        return self


class Calendar(Data):
    weekly: list[Hours | None] = Field(min_length=7, max_length=7)
    blocks: list[Block] = Field(max_length=240)
    breaks: list[Break] = Field(default_factory=list, max_length=56)
    special: list[ExceptionDay] = Field(default_factory=list, max_length=100)
    closures: list[Closure] = Field(default_factory=list, max_length=100)
    first_day: date | None = None
    last_day: date | None = None
    interval: Interval
    start_interval: Interval | None = None
    minimum: Minute = 0
    maximum: Minute
    advance_days: int = Field(ge=0, le=365, strict=True)
    release_at: Minute = 0
    same_day: StrictBool
    cutoff: Minute
    notice: Minutes
    cancel_notice: Minutes
    automatic: StrictBool

    @property
    def start_step(self):
        return self.start_interval or self.interval

    @property
    def minimum_minutes(self):
        return self.minimum or self.interval

    @model_validator(mode="after")
    def validate_rules(self):
        if self.maximum < self.interval or self.maximum % self.interval:
            raise ValueError("최대 이용 시간은 예약 단위의 배수로 설정하세요.")
        if self.minimum > self.maximum or self.minimum % self.interval:
            raise ValueError("최소 시간은 최대 시간 이내의 예약 단위 배수로 설정하세요.")
        if not any(self.weekly) and not any(r.hours for r in self.special):
            raise ValueError("운영하는 요일이나 특별 운영일을 선택해 주세요.")
        if len({r.day for r in self.special}) != len(self.special):
            raise ValueError("같은 날짜의 특별 운영은 한 번만 설정해 주세요.")
        for hours in [*self.weekly, *(s.hours for s in self.special)]:
            if hours and hours.end - hours.start < self.minimum_minutes:
                raise ValueError("운영 시간이 최소 이용 시간보다 짧습니다.")
        if self.first_day and self.last_day and self.first_day > self.last_day:
            raise ValueError("운영 종료일이 시작일보다 앞섭니다.")
        if not self.same_day and not self.advance_days:
            raise ValueError("당일을 제외하면 사전 예약 기간이 필요합니다.")
        if self.same_day and not self.cutoff:
            raise ValueError("당일 마감 시간을 확인하세요.")
        if self.release_at == 1440 or (not self.advance_days and self.release_at >= self.cutoff):
            raise ValueError("예약이 열리는 시간을 확인해 주세요.")
        if self.notice >= (self.advance_days + 1) * 1440 - self.release_at:
            raise ValueError("신청 마감이 사전 예약 기간보다 깁니다.")
        return self

    def public(self, cap: int):
        return {
            **self.model_dump(
                mode="json",
                exclude={"blocks", "weekly", "breaks", "special", "closures", "conditions"},
            ),
            "minimum": self.minimum_minutes,
            "advance_days": min(cap, self.advance_days),
        }

    def hours(self, day: date) -> tuple[Hours | None, str]:
        if (self.first_day and day < self.first_day) or (self.last_day and day > self.last_day):
            return None, "운영 기간에 해당하는 날짜를 선택하세요."
        if any(c.first <= day <= c.last for c in self.closures):
            return None, "휴관 기간입니다."
        special = next((d for d in self.special if d.day == day), None)
        hours = special.hours if special else self.weekly[day.weekday()]
        if not hours:
            return None, "휴관일입니다."
        return hours, ""

    def stops(self, day: date):
        base = midnight(day)
        for block in self.blocks:
            if day == block.day:
                yield base + block.start * 60, base + block.end * 60
        if not any(s.day == day and s.skip_breaks for s in self.special):
            for pause in self.breaks:
                if pause.scheduled(day) and day not in pause.exceptions:
                    yield base + pause.start * 60, base + pause.end * 60

    def operating(self, start: int, end: int):
        day = datetime.fromtimestamp(start, KST).date()
        hours, reason = self.hours(day)
        if not hours:
            raise HTTPException(422, reason)
        base = midnight(day)
        if start < base + hours.start * 60 or end > base + hours.end * 60:
            raise HTTPException(422, "운영 시간 안에서 이용 시간을 선택하세요.")
        if any(start < b and a < end for a, b in self.stops(day)):
            raise HTTPException(409, "휴게 시간 또는 이용이 제한된 시간입니다.")


def midnight(day: date):
    return int(datetime(day.year, day.month, day.day, tzinfo=KST).timestamp())


def window(rules: Calendar, day: date, now: int, cap: int) -> tuple[Hours | None, str]:
    current = datetime.fromtimestamp(now, KST)
    diff = (day - current.date()).days
    advance = min(cap, rules.advance_days)
    if diff < 0 or diff > advance:
        return None, "사전 예약 기간에 해당하는 날짜를 선택하세요."
    at = current.hour * 60 + current.minute
    if diff == advance and at < rules.release_at:
        return (
            None,
            f"오늘 {rules.release_at // 60:02d}:{rules.release_at % 60:02d}부터 신청할 수 있습니다.",
        )
    if not diff:
        if not rules.same_day:
            return None, "당일 예약은 받지 않습니다."
        if at >= rules.cutoff:
            return None, "오늘 예약은 마감되었습니다."
    return rules.hours(day)


def validate(rules: Calendar, start: int, end: int, now: int, cap: int, *, walk_in: bool = False):
    day = datetime.fromtimestamp(start, KST).date()
    hours, reason = window(rules, day, now, cap)
    if not hours:
        raise HTTPException(422, reason)
    if start < now + rules.notice * 60:
        raise HTTPException(422, "이 시간의 신청이 마감되었습니다.")
    if start > now + cap * 86400:
        raise HTTPException(422, "기관의 사전 신청 기한을 확인하세요.")
    unit = rules.interval * 60
    opening = midnight(day) + hours.start * 60
    if not walk_in and (start - opening) % (rules.start_step * 60):
        raise HTTPException(
            422, f"운영 시작 시각부터 {rules.start_step}분 간격으로 시작 시각을 선택해 주세요."
        )
    if (end - start) % unit or not rules.minimum_minutes * 60 <= end - start <= rules.maximum * 60:
        raise HTTPException(
            422,
            f"{rules.interval}분 단위로 최소 {rules.minimum_minutes}분, 최대 {rules.maximum}분까지 신청할 수 있습니다.",
        )
    rules.operating(start, end)


def free_hours(
    rules: Calendar,
    day: date,
    now: int,
    cap: int,
    unavailable: list[tuple[int, int]],
    *,
    minimum: int = 0,
):
    hours, reason = window(rules, day, now, cap)
    if not hours:
        return [], reason
    start_of_day = midnight(day)
    unit = rules.interval * 60
    base = start_of_day + hours.start * 60
    close = start_of_day + hours.end * 60
    # Starts and durations can be incommensurate. At each earlier start,
    # include only obstacles that end strictly after it. Their earliest
    # opening bounds the free segment, even when the slot is already busy.
    limit = close
    busy = sorted(
        ((a, b) for a, b in (*rules.stops(day), *unavailable) if a < b),
        key=lambda span: span[1],
    )
    minimum_seconds = max(rules.minimum_minutes, minimum) * 60
    slots = []
    for start in reversed(range(base, close, rules.start_step * 60)):
        if start < now + rules.notice * 60:
            break
        while busy and busy[-1][1] > start:
            limit = min(limit, busy.pop()[0])
        usable = min((limit - start) // unit * unit, rules.maximum * 60)
        if start <= now + cap * 86400 and usable >= minimum_seconds:
            slots.append([start, start + usable])
    return slots[::-1], "" if slots else "선택한 날짜에 예약 가능한 시간이 없습니다."
