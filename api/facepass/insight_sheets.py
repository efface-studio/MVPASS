"""Excel projections of the dashboard aggregates. Never loads individual records."""

from datetime import timedelta

from fastapi import HTTPException

from . import sheets
from .features import PLANS

METRICS = {
    "attendance": ("출석", "건", "실제 출석 시각 기준. 취소된 출석과 동아리 활동은 제외"),
    "reservation": ("예약 이용", "건", "예약을 실제로 이용한 시각 기준"),
    "room": ("장소 대관", "건", "접수일 기준. 취소·반려된 신청도 포함"),
    "visitor": ("행사 신청", "건", "접수일 기준. 순번 대기·취소·반려도 포함"),
    "item": ("물품 대여", "건", "접수일 기준. 빌린 물품 수와 관계없이 신청당 한 건"),
    "organizations": ("신규 기관", "곳", "기관 등록일 기준. 현재 일시 중지된 기관도 포함"),
    "inquiries": ("도입 문의", "건", "접수일 기준. 보관 기간이 끝난 문의는 제외"),
}
GROUPS = {
    "methods": (
        "출석·이용 확인 방법",
        {
            "kiosk_login": "키오스크 로그인",
            "qr": "회원 QR",
            "face": "얼굴인식",
            "operator": "담당자 확인",
            "local_face": "단말 얼굴인식",
            "local_operator": "단말 직접 확인",
        },
    ),
    "applications": (
        "신청 처리 상태",
        {
            "waiting": "순번 대기",
            "pending": "승인 대기",
            "approved": "승인·신청 완료",
            "declined": "반려",
            "canceled": "취소",
            "in_use": "이용 중",
            "completed": "이용 완료",
            "expired": "기한 만료",
        },
    ),
    "plans": ("신규 기관 이용 등급", PLANS),
    "availability": ("신규 기관 이용 상태", {"enabled": "이용 중", "paused": "일시 중지"}),
    "inquiries": ("도입 문의 상태", {"new": "신규", "active": "상담 중", "closed": "종료"}),
}
WEEKDAYS = ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"]
AXES = {"day": "일별", "weekday": "요일별", "hour": "시간대별"}


def by_day_of_week(start, daily, key):
    totals = [0] * 7
    for index, row in enumerate(daily):
        totals[(start.weekday() + index) % 7] += row.get(key, 0)
    return totals


def trends(data, metrics, selected, axis, site):
    selected = selected or metrics[0]
    if selected not in metrics:
        raise HTTPException(403, "이 지표를 조회할 수 없습니다.")
    metrics = [selected, *[m for m in metrics if m != selected]]
    conditions = [
        ["범위", site if site is not None else "서비스 운영"],
        ["선택 지표", METRICS[selected][0]],
        ["그래프", AXES[axis]],
        ["조회 시작일", data["start"]],
        ["조회 종료 (한국 시간)", sheets.local(data["as_of"])],
        ["비교 시작일", data["prior_start"]],
        ["비교 종료 (한국 시간)", sheets.local(data["prior_as_of"])],
        [
            "집계 기준",
            "오늘 진행 중 · 마지막 날 같은 시각까지 비교"
            if data["partial"]
            else "한국 시간 기준 하루 전체",
        ],
        ["상태 기준", "파일 생성 시 보관 중인 기록의 처리 상태"],
    ]
    summary = []
    series = {key: [] for key in AXES}
    groups = []
    places = []
    for key in metrics:
        title, unit, meaning = METRICS[key]
        counts = [day.get(key, 0) for day in data["daily"]]
        total = sum(counts)
        prior = data["previous"].get(key, 0)
        hours = [h.get(key, 0) for h in data["hours"]]
        peak = f"{hours.index(max(hours)):02d}시" if total else None
        summary.append(
            [
                title,
                unit,
                total,
                prior,
                total - prior,
                100 * (total - prior) / prior if prior else None,
                total / len(counts),
                sum(n > 0 for n in counts),
                peak,
                meaning,
            ]
        )
        for i, count in enumerate(counts):
            other = data["prior_daily"][i].get(key, 0)
            series["day"].append(
                [
                    title,
                    unit,
                    data["start"] + timedelta(days=i),
                    count,
                    data["prior_start"] + timedelta(days=i),
                    other,
                    count - other,
                ]
            )
        current = by_day_of_week(data["start"], data["daily"], key)
        before = by_day_of_week(data["prior_start"], data["prior_daily"], key)
        for label, count, other in zip(WEEKDAYS, current, before, strict=True):
            series["weekday"].append([title, unit, label, count, other, count - other])
        for i, count in enumerate(hours):
            other = data["prior_hours"][i].get(key, 0)
            series["hour"].append(
                [title, unit, f"{i:02d}:00–{i:02d}:59", count, other, count - other]
            )
        for item in data["sites"]:
            current_n = item["current"].get(key, 0)
            before_n = item["previous"].get(key, 0)
            if current_n or before_n:
                places.append(
                    [
                        title,
                        item["name"],
                        current_n,
                        before_n,
                        current_n - before_n,
                        100 * current_n / total if total else None,
                    ]
                )
    for group, (label, names) in GROUPS.items():
        now = data["groups"].get(group, {})
        prior_counts = data["prior_groups"].get(group, {})
        for k in sorted(now.keys() | prior_counts.keys()):
            n = now.get(k, 0)
            before_n = prior_counts.get(k, 0)
            groups.append([label, names.get(k, k), n, before_n, n - before_n])
    tabs = [
        (
            "통계 요약",
            [
                "지표",
                "단위",
                "조회 기간",
                "비교 기간",
                "증감",
                "증감률 (%)",
                "하루 평균",
                "기록이 있는 날",
                "가장 많은 시간",
                "집계 기준",
            ],
            summary,
        ),
        ("조회 조건", ["항목", "적용 값"], conditions),
    ]
    for key in [axis, *[k for k in AXES if k != axis]]:
        cols = (
            ["조회일", "조회 기간", "비교일", "비교 기간", "증감"]
            if key == "day"
            else [
                "요일" if key == "weekday" else "시간대 (한국 시간)",
                "조회 기간",
                "비교 기간",
                "증감",
            ]
        )
        tabs.append((AXES[key], ["지표", "단위", *cols], series[key]))
    if site is not None:
        tabs.append(
            (
                "사업장별",
                ["지표", "사업장", "조회 기간", "비교 기간", "증감", "조회 비중 (%)"],
                places,
            )
        )
    tabs.append(("상태 및 분류", ["구분", "항목", "조회 기간", "비교 기간", "증감"], groups))
    return sheets.workbook("mvpass-trends.xlsx", tabs)
