"""Authorized, explicit column projections for the admin and operator workbooks."""

from __future__ import annotations

from datetime import date, datetime
from io import BytesIO
from typing import TYPE_CHECKING
from unicodedata import east_asian_width
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Response

from .features import FEATURES, PLANS
from .tenant_address import display_kiosk, display_slug

if TYPE_CHECKING:
    from .auth import Admin
    from .platform_console import Operator

MAX_ROWS = 10_000
FETCH_ROWS = MAX_ROWS + 1
ZONE = ZoneInfo("Asia/Seoul")


def app_version(value: str | None):
    return value.removeprefix("moveface-") if value else None


def check_limit(length: int):
    if length > MAX_ROWS:
        raise HTTPException(422, "검색 조건이나 기간을 좁혀 10,000건 이하로 내려받으세요.")


def require(ctx: Admin):
    ctx.contract.require("xlsx")
    if ctx.role == "auditor":
        raise HTTPException(403, "조회 전용 계정은 다운로드할 수 없습니다.")


def local(value):
    if value is None:
        return None
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if not isinstance(value, datetime):
        value = datetime.fromtimestamp(value, ZONE)
    return value.astimezone(ZONE).replace(tzinfo=None, microsecond=0)


def date_cell(key):
    return lambda row: local(row.get(key))


def label(key, names):
    return lambda row: names.get(row.get(key), row.get(key))


def width(value):
    if isinstance(value, datetime):
        return 22
    return sum(2 if east_asian_width(c) in ("W", "F") else 1 for c in str(value or "")[:50]) + 3


def spreadsheet(title: str, filename: str, columns: list[str], rows: list[list]):
    return workbook(filename, [(title, columns, rows)])


EXCEL_BASE = {
    "font_name": "맑은 고딕",
    "font_size": 10,
    "valign": "vcenter",
    "font_color": "#182439",
}
EXCEL_HEADER = {
    **EXCEL_BASE,
    "bold": True,
    "font_color": "white",
    "bg_color": "#1F3A5F",
    "align": "center",
}
EXCEL_TOTAL = {"bold": True, "bg_color": "#E2F0D9"}


def workbook(filename: str, tables: list[tuple[str, list[str], list[list]]]):
    """Use the same typed cells and allowlisted column names on every sheet."""
    import xlsxwriter

    for _, _, rows in tables:
        check_limit(len(rows))
    out = BytesIO()
    with xlsxwriter.Workbook(
        out, {"in_memory": True, "strings_to_formulas": False, "strings_to_urls": False}
    ) as book:
        header = book.add_format(EXCEL_HEADER)
        summary = book.add_format({**EXCEL_HEADER, "bg_color": "#548235"})
        formats = {}
        for stripe, color in enumerate(["#FFFFFF", "#F3F7FC", EXCEL_TOTAL["bg_color"]]):
            for key, props in (
                ("text", {}),
                ("day", {"num_format": "yyyy-mm-dd"}),
                ("decimal", {"num_format": "#,##0.00"}),
                ("date", {"num_format": "yyyy-mm-dd hh:mm:ss"}),
                ("number", {"num_format": "#,##0"}),
            ):
                formats[stripe, key] = book.add_format(
                    {
                        **EXCEL_BASE,
                        "bg_color": color,
                        "bold": stripe == 2,
                        "bottom": 1,
                        "bottom_color": "#DCE6F1",
                        **props,
                    }
                )
        for title, columns, rows in tables:
            sheet = book.add_worksheet(title)
            sheet.set_default_row(20)
            sheet.set_row(0, 28)
            sheet.set_paper(9)
            if len(columns) > 6:
                sheet.set_landscape()
            sheet.fit_to_pages(1, 0)
            sheet.repeat_rows(0)
            totals = {
                i
                for i, name in enumerate(columns)
                if name in ("유아 계", "청소년계", "성인 계", "합계", "총계")
            }
            for i, name in enumerate(columns):
                sheet.write_string(0, i, name, summary if i in totals else header)
            sheet.hide_gridlines(2)
            sheet.freeze_panes(1, 0)
            for col, name in enumerate(columns):
                size = max([width(name) + 4] + [width(row[col]) for row in rows[:200]])
                sheet.set_column(col, col, min(52, max(13, size)))
            for i, row in enumerate(rows, 1):
                for j, value in enumerate(row):
                    style = 2 if j in totals else i % 2
                    if value is None:
                        sheet.write_blank(i, j, None, formats[style, "text"])
                    elif isinstance(value, datetime):
                        sheet.write_datetime(i, j, value, formats[style, "date"])
                    elif isinstance(value, date):
                        sheet.write_datetime(i, j, value, formats[style, "day"])
                    elif isinstance(value, float):
                        sheet.write_number(i, j, value, formats[style, "decimal"])
                    elif isinstance(value, int) and not isinstance(value, bool):
                        sheet.write_number(i, j, value, formats[style, "number"])
                    else:
                        # Preserve leading zeros and literal formula/URL prefixes.
                        sheet.write_string(i, j, str(value), formats[style, "text"])
            sheet.autofilter(0, 0, len(rows), len(columns) - 1)
    return Response(
        out.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


def table(name, records):
    check_limit(len(records))
    title, columns = TABLES[name]
    if name in ("people", "administrators") and records and "org_address" in records[0]:
        columns = {"기관명": "org_name", "기관 주소": "org_address", **columns}
    if name == "people" and records and "web_login" in records[0]:
        columns = {**columns, "회원 아이디": "web_login"}
    if name == "applications" and records:
        kinds = {row["kind"] for row in records}
        omit = set()
        if "item" not in kinds:
            omit.update(("미반납", "정상 반납", "점검 중", "분실"))
        if not any((row.get("rental") or {}).get("linked_name") for row in records):
            omit.update(key for key in columns if key.startswith("연계 "))
        if "visitor" not in kinds:
            omit.update(("대기 순번", "대기 확정"))
        columns = {k: v for k, v in columns.items() if k not in omit}
    values = [
        [r.get(col) if isinstance(col, str) else col(r) for col in columns.values()]
        for r in records
    ]
    return spreadsheet(title, "mvpass-" + name + ".xlsx", list(columns), values)


def admin_file(ctx: Admin, name: str, site: UUID | None, records: list[dict]):
    require(ctx)
    response = table(name, records)
    ctx.audit("excel." + name, site=ctx.allow_site(site))
    return response


def operator_file(ctx: Operator, name: str, records: list[dict], *, org_id: UUID | None = None):
    response = table(name, records)
    if org_id:
        ctx.conn.execute(
            """INSERT INTO control.changes(operator_id,action,org_id)
              VALUES (%s,%s,%s)""",
            (ctx.id, "excel." + name, org_id),
        )
    else:
        ctx.audit("excel." + name)
    return response


def prepare_people(records, site=None):
    for r in records:
        permissions = [p for p in r["permissions"] if not site or p["site_id"] == str(site)]
        r["sites"] = ", ".join(p["site_name"] for p in permissions)
        r["expires"] = "\n".join(
            f"{p['site_name']} · {local(p['ends']):%Y-%m-%d %H:%M}" for p in permissions
        )
        r["active_sites"] = ", ".join(p["site_name"] for p in permissions if p["enabled"])


def people(ctx, site, records):
    prepare_people(records, site)
    return admin_file(ctx, "people", site, records)


FEATURE_NAMES = {f.key: f.name for f in FEATURES}
KIND = label("kind", {"visitor": "행사", "room": "장소", "item": "물품"})
STATUS = label("enabled", {True: "활성", False: "중지"})
SITE = "site_name"
PERIOD = {"시작 (한국 시간)": date_cell("starts"), "종료 (한국 시간)": date_cell("ends")}
INTERESTS = {
    "attendance": "출석·QR",
    "face": "얼굴 인증",
    "events": "행사 신청",
    "rooms": "장소 대관",
    "rentals": "물품 대여",
    "booking": "서비스 예약",
    "sites": "여러 지점 관리",
    "visits": "방문 접수",
    "waitlist": "대기 관리",
    "reports": "보고서",
    "clubs": "동아리",
    "custom": "맞춤 개발",
    "website": "홈페이지 제작",
    "consultation": "상담 후 결정",
}
SYSTEM_NAMES = {"android": "Android", "ipados": "iPadOS", "ios": "iOS·iPadOS", "windows": "Windows"}
OPERATOR_ACTIONS = {
    "excel.organizations": "기관 목록 Excel 저장",
    "excel.people": "사용자 Excel 저장",
    "excel.administrators": "관리자 계정 Excel 저장",
    "excel.publications": "전체 발행 기록 Excel 저장",
    "excel.approvals": "기기 승인 Excel 저장",
    "excel.fleet": "업데이트 기기 Excel 저장",
    "excel.features": "사용 기능 Excel 저장",
    "excel.inquiries": "도입 문의 Excel 저장",
    "excel.changes": "변경 이력 Excel 저장",
    "excel.trends": "기간별 통계 Excel 저장",
    "workspace.opened": "기관 업무 열기",
    "workspace.action": "기관 업무 처리",
    "face.approved": "얼굴인식 기기 승인",
    "face.reapproved": "얼굴인식 기기 재승인",
    "face.extended": "기기 승인 연장",
    "face.shortened": "기기 승인 기간 단축",
    "face.stopped": "기기 승인 중지",
    "ios.registration": "iOS 서명본 등록 요청",
    "ota.published": "키오스크 업데이트 발행",
    "ota.stopped": "키오스크 업데이트 중단",
    "created": "기관 생성",
    "updated": "설정 변경",
    "resumed": "이용 재개",
    "paused": "일시 중지",
    "login": "운영자 로그인",
    "logout": "운영자 로그아웃",
    "operator.created": "운영자 등록",
    "excel.operators": "운영 계정 Excel 저장",
    "operator.joined": "운영자 초대 수락",
    "operator.team_invite": "운영자 초대",
    "operator.team_recover": "운영자 복구 코드 발급",
    "operator.team_revoke": "운영자 코드 회수",
    "operator.team_enable": "운영자 이용 재개",
    "operator.team_disable": "운영자 이용 중지",
    "operator.team_logout": "운영자 접속 종료",
    "operator.team_promote": "운영 계정 관리 권한 부여",
    "operator.team_demote": "운영 계정 관리 권한 해제",
    "operator.team_review": "운영자 권한 검토",
    "operator.password": "비밀번호 변경",
    "operator.logout_others": "다른 접속 종료",
    "branding": "로고·강조색 변경",
    "settings": "이용 정책 변경",
    "revoked": "기관 전체 로그아웃",
    "address": "기관 주소 변경",
    "admin.invite": "관리자 초대",
    "admin.joined": "초대 수락",
    "admin.recovery": "관리자 복구 코드 발급",
    "admin.role": "담당 사업장·역할 변경",
    "admin.revoke_code": "발급 코드 회수",
    "admin.recovered": "관리자 계정 복구",
    "operator.end_session": "운영자 접속 종료",
    "operator.recovery_issued": "운영자 복구 코드 발급",
    "operator.recovered": "운영자 계정 복구",
    "admin.enable": "관리자 이용 재개",
    "admin.disable": "관리자 이용 중지",
    "admin.logout": "관리자 로그아웃",
}


def operator_action(row):
    action = row["action"]
    if action.startswith("oauth."):
        return "간편 로그인 설정 변경"
    return OPERATOR_ACTIONS.get(action, action)


TABLES = {
    "operators": (
        "서비스 운영자",
        {
            "운영자 아이디": "login",
            "계정 권한": label("role", {"manager": "계정 관리자", "staff": "운영자"}),
            "상태": label(
                "status",
                {
                    "active": "활성",
                    "disabled": "중지",
                    "invited": "초대 중",
                    "expired": "초대 필요",
                },
            ),
            "접속 수": "sessions",
            "최근 로그인": date_cell("last_login"),
            "검토 일시": date_cell("reviewed_at"),
            "다음 검토일": lambda r: r["review_due"].isoformat() if r["review_due"] else None,
        },
    ),
    "clubs": (
        "동아리 목록",
        {
            "동아리": "name",
            "활동 분야": "field",
            "소개": "summary",
            "모임 시간·장소": "meeting_info",
            "상태": lambda r: (
                "운영 중지" if not r["active"] else "모집 중" if r["recruiting"] else "모집 마감"
            ),
            "동아리원 수": "member_count",
            "심사 대기": "pending",
        },
    ),
    "audit": (
        "감사 기록",
        {
            "작업 시각": date_cell("created_at"),
            "사업장": "site_name",
            "작업": "title",
            "실행자": "actor_name",
            "실행 기기 계정": "actor_kiosk",
            "실행자 ID": "actor_id",
            "대상": "target_name",
            "대상 기기 계정": "target_kiosk",
            "대상 ID": "target_id",
            "작업 코드": "action",
            "기록 ID": "id",
        },
    ),
    "responses": (
        "참가자 응답 집계",
        {"항목": "question", "선택지": "option", "응답 인원": "count"},
    ),
    "publications": (
        "전체 발행 기록",
        {
            "발행 번호": "revision",
            "제목": "title",
            "구분": label("kind", {"app": "앱 설치", "display": "환영 화면"}),
            "기관 수": "organizations",
            "운영체제": lambda r: ", ".join(
                SYSTEM_NAMES.get(system, system) for system in r["platforms"]
            ),
            "발행 시각": date_cell("created_at"),
            "중단 시각": date_cell("stopped_at"),
        },
    ),
    "features": (
        "사용 기능",
        {
            "분류": "group",
            "기능명": "name",
            "기본 제공 최저 등급": label("minimum", PLANS),
            "이용 중인 기관": "active",
            "전체 적용 기관": "total",
        },
    ),
    "approvals": (
        "기기 승인",
        {
            "기관명": "organization",
            "기관 주소": lambda r: display_slug(r["slug"]) if r["slug"] else None,
            "사업장": "site",
            "기기 이름": "device",
            "키오스크 아이디": lambda r: r["kiosk_code"] + "." + r["login"] if r["login"] else None,
            "운영체제": label("platform", {"ios": "iOS", "ipados": "iPadOS", "android": "Android"}),
            "앱": label("moveface", {True: "출석 미기록", False: "무브패스"}),
            "앱 버전": lambda r: app_version(r["app_version"]),
            "인증 방식": label(
                "camera",
                {
                    "depth": "TrueDepth · 깊이 확인",
                    "rgb_challenge_v1": "일반 카메라 · 동작 확인 시험",
                    "unavailable": "카메라 미지원",
                },
            ),
            "승인 상태": label(
                "status",
                {
                    "pending": "승인 대기",
                    "changed": "재승인 필요",
                    "active": "승인됨",
                    "expired": "기간 만료",
                    "stopped": "승인 중지",
                    "unavailable": "승인 불가",
                },
            ),
            "승인 시작": date_cell("starts"),
            "만료": date_cell("expires"),
            "승인 중지": date_cell("stopped_at"),
            "마지막 통신": date_cell("last_seen"),
        },
    ),
    "fleet": (
        "업데이트 기기",
        {
            "기관명": "organization",
            "기관 주소": "address",
            "기기 이름": "name",
            "운영체제": label(
                "platform",
                {"android": "Android", "ipados": "iPadOS", "ios": "iOS", "windows": "Windows"},
            ),
            "연결": label("online", {True: "온라인", False: "오프라인"}),
            "최근 접속": date_cell("last_seen"),
            "앱 버전": lambda r: app_version(r["version"] or r["app_version"]),
            "빌드": "build",
            "환영 화면 번호": "display_revision",
            "앱 발행 번호": "app_revision",
            "마지막 보고 상태": label(
                "status",
                {
                    "idle": "확인 중",
                    "waiting": "대기 중",
                    "approval": "설치 승인 필요",
                    "downloading": "다운로드 중",
                    "installing": "설치 중",
                    "failed": "설치 확인 필요",
                    "installed": "설치 완료",
                    "newer": "최신 버전 사용 중",
                    None: "확인 기록 없음",
                },
            ),
            "마지막 보고": date_cell("reported"),
        },
    ),
    "people": (
        "사용자",
        {
            "사용자 번호": "employee_no",
            "이름": "name",
            "소속": "affiliation",
            "계정 상태": STATUS,
            "사업장": "sites",
            "이용 권한 켜짐": "active_sites",
            "사업장별 이용 종료 (한국 시간)": "expires",
        },
    ),
    "members": (
        "회원 계정",
        {
            "신청 일시": date_cell("requested_at"),
            "아이디": "login",
            "이름": "name",
            "사용자 번호": "employee_no",
            "회원 번호": "member_number",
            "상태": "display_state",
        },
    ),
    "bookings": (
        "예약 관리",
        {
            "사업장": SITE,
            "서비스": "service",
            "사용자": "user_name",
            "소속": "affiliation",
            **PERIOD,
            "상태": "display_state",
            "이용 시각": date_cell("used_at"),
            "취소 시각": date_cell("canceled_at"),
        },
    ),
    "sites": (
        "사업장",
        {
            "사업장": "name",
            "위치": "location",
            "운영": STATUS,
            "사용자 수": "people_count",
            "키오스크 수": "device_count",
        },
    ),
    "devices": (
        "키오스크",
        {
            "사업장": SITE,
            "기기 이름": "name",
            "키오스크 아이디": lambda r: display_kiosk(r["kiosk_login"]),
            "운영체제": label(
                "platform",
                {"ios": "iOS", "ipados": "iPadOS", "windows": "Windows", "android": "Android"},
            ),
            "용도": label(
                "purpose",
                {"attendance": "출석 체크", "access": "출입 통제", "reservation": "예약 확인"},
            ),
            "상태": label(
                "state",
                {
                    "new": "연결 대기",
                    "paired": "연결됨",
                    "blocked": "사용 중지",
                    "wipe": "폐기 대기",
                    "wiped": "폐기 완료",
                },
            ),
            "네트워크": lambda r: (
                ("온라인" if r["online"] else "오프라인") if r["state"] == "paired" else None
            ),
            "앱 버전": lambda r: app_version(r["app_version"]),
            "마지막 연결": date_cell("last_seen"),
        },
    ),
    "calls": (
        "직원 호출",
        {
            "사업장": SITE,
            "키오스크": "device_name",
            "요청": date_cell("requested_at"),
            "언어": label(
                "language", {"ko": "한국어", "ja": "일본어", "zh": "중국어", "en": "영어"}
            ),
            "상태": label(
                "state",
                {
                    "late": "미응답",
                    "active": "응대 중",
                    "waiting": "응대 대기",
                    "done": "응대 완료",
                },
            ),
            "확인 담당자": "handler",
            "확인": date_cell("accepted_at"),
            "응답 시간(초)": lambda r: (
                r["accepted_at"] - r["requested_at"] if r["accepted_at"] else None
            ),
            "완료 담당자": "finisher",
            "완료": date_cell("completed_at"),
        },
    ),
    "room_companions": (
        "대관 동반자",
        {
            "대관 장소": "place",
            "시작": date_cell("starts"),
            "종료": date_cell("ends"),
            "순번": "position",
            "역할": "role",
            "확인 방법": "method",
            "이름": "name",
            "연령대": "band",
            "연락처": "phone",
        },
    ),
    "applications": (
        "이용 신청",
        {
            "접수 일시": date_cell("submitted_at"),
            "사업장": SITE,
            "구분": KIND,
            "장소·물품·행사": lambda r: r.get("event_name") or r["resource_name"],
            "접수 경로": label(
                "source",
                {
                    "public": "온라인 신청",
                    "admin": "관리자 접수",
                    "kiosk": "키오스크 접수",
                    "member": "회원 웹",
                },
            ),
            "신청자": "name",
            "소속": "affiliation",
            "인원·수량": "quantity",
            "미반납": lambda r: r.get("returns", {}).get("main", {}).get("remaining"),
            "정상 반납": lambda r: r.get("returns", {}).get("main", {}).get("normal"),
            "점검 중": lambda r: r.get("returns", {}).get("main", {}).get("damaged"),
            "분실": lambda r: r.get("returns", {}).get("main", {}).get("missing"),
            "연계 물품": lambda r: (r.get("rental") or {}).get("linked_name"),
            "연계 수량": lambda r: (r.get("rental") or {}).get("linked_count"),
            "연계 미반납": lambda r: r.get("returns", {}).get("linked", {}).get("remaining"),
            "연계 정상 반납": lambda r: r.get("returns", {}).get("linked", {}).get("normal"),
            "연계 점검 중": lambda r: r.get("returns", {}).get("linked", {}).get("damaged"),
            "연계 분실": lambda r: r.get("returns", {}).get("linked", {}).get("missing"),
            "대기 순번": "position",
            "대기 확정": date_cell("promoted_at"),
            "반려 안내": "decision",
            "상태": label(
                "state",
                {
                    "approved": "확정",
                    "in_use": "이용 중",
                    "completed": "완료",
                    "declined": "반려",
                    "canceled": "취소",
                    "waiting": "대기",
                    "pending": "승인 대기",
                    "expired": "만료",
                },
            ),
            **PERIOD,
            "이용 시작": date_cell("started_at"),
            "이용 종료": date_cell("finished_at"),
        },
    ),
    "returns": (
        "물품 반납 이력",
        {
            "처리 일시": date_cell("changed_at"),
            "사업장": SITE,
            "물품": "item",
            "구분": lambda r: "연계 물품" if r["companion"] else "주 물품",
            "처리": label(
                "operation", {"return": "담당자 반납", "self": "직접 반납", "restore": "재고 복구"}
            ),
            "정상 반납": "normal",
            "점검": lambda r: r["damaged"] if r["operation"] != "restore" else 0,
            "분실": lambda r: r["missing"] if r["operation"] != "restore" else 0,
            "수리 완료": lambda r: r["damaged"] if r["operation"] == "restore" else 0,
            "분실 회수": lambda r: r["missing"] if r["operation"] == "restore" else 0,
            "정리 완료 시각": lambda r: (
                local(r["ready_at"]) if r["normal"] or r["operation"] == "restore" else None
            ),
            "대여 시작": date_cell("starts"),
            "신청 ID": lambda r: str(r["application_id"]),
        },
    ),
    "work": (
        "처리할 신청",
        {
            "사업장": SITE,
            "구분": KIND,
            "대상": "resource_name",
            "인원·수량": "quantity",
            "미반납": "remaining",
            "연계 미반납": "companion_remaining",
            "업무": label(
                "topic",
                {
                    "pending": "승인 대기",
                    "due": "종료 임박",
                    "late": "기한 초과",
                    "pickup": "수령 대기",
                    "entry": "입장 대기",
                    "missed": "미수령 만료",
                },
            ),
            **PERIOD,
            "처리 기한": date_cell("deadline"),
        },
    ),
    "resources": (
        "장소·물품",
        {
            "사업장": SITE,
            "구분": KIND,
            "이름": "name",
            "정원·보유 수량": "units",
            "이용 중": "in_use",
            "점검 중": "damaged",
            "분실": "missing",
            "접수": lambda r: (
                "보관" if r["archived"] else "접수 중" if r["enabled"] else "접수 중지"
            ),
        },
    ),
    "usage": (
        "공간 이용 현황",
        {
            "공간": "room",
            "분류": "category",
            "프로그램": "program",
            "대표자": "leader",
            "상태": label(
                "state",
                {
                    "approved": "확정",
                    "in_use": "이용 중",
                    "completed": "완료",
                    "declined": "반려",
                    "canceled": "취소",
                    "waiting": "대기",
                    "pending": "승인 대기",
                    "expired": "만료",
                    "voided": "취소 처리",
                },
            ),
            **PERIOD,
            "실제 시작": date_cell("started_at"),
            "실제 종료": date_cell("finished_at"),
            "예정 인원": "planned",
            "이용 인원": "actual",
            "정정 횟수": "corrections",
        },
    ),
    "blocks": ("사용 제한 일정", {"공간": "name", **PERIOD, "사유": "reason"}),
    "events": (
        "행사",
        {
            "행사명": "name",
            "장소": "location",
            **PERIOD,
            "정원": "units",
            "신청": "registered",
            "참석": "attended",
            "대기": "waiting",
            "대기 정원": "wait_limit",
            "단체 참석": "group_total",
            "설정": STATUS,
        },
    ),
    "desk": (
        "현장 접수",
        {
            "입장": date_cell("entered"),
            "퇴장": date_cell("departed"),
            "만료": date_cell("expires"),
            "상태": "display_state",
            "키오스크": "device",
            "유형": label("member", {True: "회원", False: "비회원"}),
            "행사": "event",
            "인원": "headcount",
        },
    ),
    "organizations": (
        "기관 목록",
        {
            "기관명": "name",
            "기관 주소": lambda r: display_slug(r["slug"]) if r["slug"] else None,
            "요금제": label("plan", PLANS),
            "상태": STATUS,
            "사용 기능": lambda r: ", ".join(
                FEATURE_NAMES.get(name, name) for name in r["features"]
            ),
            "등록일": date_cell("created_at"),
            "최근 변경": date_cell("updated_at"),
        },
    ),
    "administrators": (
        "기관 관리자",
        {
            "아이디": "login",
            "역할": label(
                "role", {"owner": "기관 관리자", "manager": "사업장 담당자", "auditor": "조회 전용"}
            ),
            "담당 범위": lambda r: r["site_name"] or "모든 사업장",
            "상태": STATUS,
            "접속 중인 세션": "sessions",
        },
    ),
    "changes": (
        "운영 변경 내역",
        {
            "처리 일시": date_cell("created_at"),
            "담당자": "login",
            "기관명": "name",
            "기관 주소": lambda r: display_slug(r["slug"]) if r["slug"] else None,
            "작업": lambda r: r.get("workspace_title") or operator_action(r),
            "기록 번호": "id",
            "기관 감사 기록 ID": lambda r: (r.get("snapshot") or {}).get("audit_id"),
            "대상 ID": lambda r: (r.get("snapshot") or {}).get("target_id"),
            "작업 코드": "action",
        },
    ),
    "inquiries": (
        "도입 문의",
        {
            "접수번호": "receipt",
            "접수 일시": date_cell("created_at"),
            "기관명": "organization",
            "기관 유형": label(
                "category",
                {
                    "youth": "청소년 시설",
                    "public": "공공기관",
                    "education": "교육기관",
                    "company": "기업",
                    "nonprofit": "비영리단체",
                    "other": "기타",
                },
            ),
            "관심 기능": lambda r: ", ".join(INTERESTS.get(key, key) for key in r["interests"]),
            "요금제": label("plan", PLANS),
            "도입 시점": label(
                "timeline",
                {
                    "soon": "1개월 이내",
                    "quarter": "3개월 이내",
                    "half": "6개월 이내",
                    "later": "6개월 이후",
                    "undecided": "미정",
                },
            ),
            "상태": label("status", {"new": "신규", "active": "상담 중", "closed": "종료"}),
            "담당자": "handler",
            "변경 일시": date_cell("updated_at"),
        },
    ),
}
