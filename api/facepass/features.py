"""Organization-wide capabilities, independent of each staff member's permissions."""

from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from psycopg import Connection

Plan = Literal["basic", "standard", "institution"]
PLANS = {"basic": "베이직", "standard": "스탠다드", "institution": "기관·단체·센터"}
KINDS = ("room", "visitor", "item")


@dataclass(frozen=True)
class Feature:
    key: str
    name: str
    group: str
    minimum: Plan = "basic"
    requires: tuple[str, ...] = ()
    any_of: tuple[str, ...] = ()


FEATURES = (
    Feature("people", "사용자 관리", "회원과 기기"),
    Feature("member", "회원 웹 가입·로그인", "회원과 기기", requires=("people",)),
    Feature("kiosk", "키오스크 연결·관리", "회원과 기기"),
    Feature("multi", "여러 사업장 관리", "회원과 기기", "standard"),
    Feature("manual", "담당자 수동 출석", "출석과 예약", requires=("people",)),
    Feature(
        "kiosk_login", "키오스크 회원 로그인·출석", "출석과 예약", requires=("member", "kiosk")
    ),
    Feature("qr", "QR 출석", "출석과 예약", requires=("member", "kiosk")),
    Feature("reservation", "서비스 예약·이용 확인", "출석과 예약", "standard", ("people",)),
    Feature("face", "얼굴 등록·인증", "출석과 예약", "institution", ("people", "kiosk")),
    Feature("offline", "오프라인 얼굴 출석", "출석과 예약", "institution", ("face",)),
    Feature("visitor", "행사 신청·참석 확인", "신청과 대여"),
    Feature("room", "장소 대관", "신청과 대여", "standard"),
    Feature("room_rules", "예약 시간·제한 설정", "신청과 대여", "standard", ("room",)),
    Feature("item", "물품 대여·반납", "신청과 대여", "standard"),
    Feature("item_rules", "물품별 대여·수령 설정", "신청과 대여", "standard", ("item",)),
    Feature("clubs", "동아리 가입·활동·출석", "신청과 대여", "standard", ("member",)),
    Feature("online", "온라인 신청 링크", "신청과 대여", any_of=KINDS),
    Feature(
        "onsite", "키오스크 현장 신청", "신청과 대여", requires=("kiosk",), any_of=(*KINDS, "clubs")
    ),
    Feature("frontdesk", "현장 입퇴장·단체 접수·행사 대기", "신청과 대여", "standard", ("onsite",)),
    Feature("forms", "가입·신청 항목 설정", "신청과 대여", any_of=("people", *KINDS)),
    Feature(
        "xlsx",
        "기록 Excel 다운로드",
        "기록과 보고서",
        any_of=("manual", "kiosk_login", "qr", "reservation", "face"),
    ),
    Feature(
        "report_pdf",
        "실적 보고서 PDF",
        "기록과 보고서",
        any_of=("manual", "kiosk_login", "qr", "reservation", "face", *KINDS),
    ),
    Feature(
        "report_excel",
        "실적 보고서 Excel",
        "기록과 보고서",
        "standard",
        any_of=("manual", "kiosk_login", "qr", "reservation", "face", *KINDS),
    ),
    Feature("audit", "감사 기록 조회", "기록과 보고서"),
    Feature(
        "youth_center",
        "청소년센터 회원·시설 운영",
        "기관별 운영 방식",
        "standard",
        ("member", "qr", "kiosk_login", "room_rules", "item", "visitor", "onsite", "online"),
    ),
)
ALL = tuple(f.key for f in FEATURES)
# This is an explicit change of operating policy, never an automatic tier upgrade.
DEFAULTS = tuple(key for key in ALL if key != "youth_center")
RANK = {key: i for i, key in enumerate(PLANS)}


def extras(plan: Plan, keys: list[str]) -> list[str]:
    return [o.key for o in FEATURES if o.key in keys and RANK[o.minimum] > RANK[plan]]


def selected(plan: Plan, keys: list[str], confirmed: list[str]) -> list[str]:
    flags = set(keys)
    if not flags or len(flags) != len(keys) or flags.difference(ALL):
        raise ValueError("기능 목록을 확인해 주세요.")
    additions = set(confirmed)
    if len(additions) != len(confirmed) or additions != set(extras(plan, keys)):
        raise ValueError("등급 외 기능을 확인해 주세요.")
    for option in FEATURES:
        if option.key not in flags:
            continue
        if not flags.issuperset(option.requires) or (
            option.any_of and flags.isdisjoint(option.any_of)
        ):
            raise ValueError("연결된 기능을 함께 선택해 주세요.")
    return [k for k in ALL if k in flags]


@dataclass(frozen=True)
class Contract:
    plan: Plan
    enabled: bool
    revision: int
    features: frozenset[str]
    admin_hours: int
    member_hours: int
    qr_seconds: int
    advance_days: int

    def has(self, *keys: str) -> bool:
        return self.enabled and self.features.issuperset(keys)

    def require(self, *keys: str):
        if not self.has(*keys):
            raise HTTPException(403, "이 기관에서 사용할 수 없는 기능입니다.")

    def require_any(self, *keys: str):
        if not self.enabled or self.features.isdisjoint(keys):
            raise HTTPException(403, "이 기관에서 사용할 수 없는 기능입니다.")

    def public(self):
        return {
            "plan": self.plan,
            "revision": self.revision,
            "features": [k for k in ALL if self.has(k)],
        }

    @property
    def kinds(self):
        return [k for k in KINDS if self.has(k)]

    @property
    def purposes(self):
        purposes = []
        if self.enabled and self.features.intersection(("manual", "kiosk_login", "qr", "face")):
            purposes.append("attendance")
        if self.has("reservation"):
            purposes.append("reservation")
        return purposes


def lock_org(conn: Connection, org: UUID, *, exclusive: bool = False):
    # Service calls share the lock. Contract changes wait for in-flight writes.
    sql = (
        "SELECT pg_advisory_xact_lock(hashtextextended(%s,309))"
        if exclusive
        else "SELECT pg_advisory_xact_lock_shared(hashtextextended(%s,309))"
    )
    conn.execute(sql, (str(org),))


def contract_for(conn: Connection, org: UUID) -> Contract:
    lock_org(conn, org)
    row = conn.execute(
        """SELECT plan,enabled,revision,features,admin_hours,member_hours,qr_seconds,advance_days
           FROM organizations WHERE id=%s""",
        (org,),
    ).fetchone()
    if not row:
        raise HTTPException(401, "기관을 확인할 수 없습니다.")
    return Contract(**{**row, "features": frozenset(row["features"])})
