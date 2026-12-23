"""Member-only desk pages. No guest grants, roster names, private posts or administrative notes."""

from uuid import UUID

from fastapi import HTTPException

from . import club_attendance, clubs
from .desk_ui import Session, field, finished, page

JOIN_STATE = {
    "pending": "가입 심사 중",
    "approved": "가입 승인",
    "rejected": "가입 반려",
    "cancelled": "신청 취소",
}


def illustration(field: str) -> str:
    # Locally bundled illustrations only. No photos or names of members.
    category = field.casefold().strip()
    for key, words in (
        ("music", ("음악", "밴드", "합주", "보컬", "music", "band")),
        ("dance", ("댄스", "무용", "춤", "dance")),
        ("photo", ("사진", "카메라", "photo", "photography")),
        ("art", ("미술", "그림", "회화", "드로잉", "art", "drawing")),
    ):
        if category in words:
            return "club-" + key
    return ""


def member(s: Session):
    s.t.contract.require("clubs", "member")
    if not s.member:
        raise HTTPException(403, "회원 확인이 필요합니다.")
    return s.member


def listing(s: Session, offset: int = 0):
    user = member(s)
    rows = clubs.catalog(s.t, user, offset=offset, size=7)
    options = []
    for row in rows[:6]:
        status = (
            "내 동아리"
            if row["role"]
            else "가입 심사 중"
            if row["pending"]
            else "모집 중"
            if row["recruiting"]
            else "모집 마감"
        )
        options.append(
            {
                **s.action(
                    row["name"],
                    "club_detail",
                    status + " · " + row["field"],
                    graphic="clubs",
                    ref=row["id"],
                ),
                "photo": illustration(row["field"]),
                "summary": row["summary"],
                "location": row["meeting_info"],
                "availability": status,
            }
        )
    if len(rows) > 6:
        options.append(s.action("다음 동아리", "clubs", offset=offset + 6))
    if not rows:
        options.append(s.action("처음으로 돌아가기", "club_exit"))
    return page(
        "동아리",
        options,
        "활동할 동아리를 선택해 주세요." if rows else "현재 운영 중인 동아리가 없습니다.",
        stage="clubs",
        kind="clubs",
    )


def detail(s: Session, ref: str):
    user = member(s)
    club = UUID(ref)
    row = clubs.find_club(s.t, club)
    info = clubs.status(s.t, club, user)
    lines = [row["summary"], row["meeting_info"], row["target"]]
    options = []
    if info["role"]:
        sessions = clubs.my_sessions(s.t, club, user)
        lines.append("내 동아리 · " + ("회장" if info["role"] == "leader" else "회원"))
        for item in sessions:
            if item["closes_at"] and not item["status"] and len(options) < 8:
                options.append(
                    s.action(
                        item["title"],
                        "club_code",
                        str(item["day"]) + " · 동아리 출석",
                        ref=ref,
                        meeting=item["id"],
                    )
                )
        lines.extend(
            f"{item['day']} · {item['title']} · {club_attendance.STATUS[item['status']]}"
            for item in [i for i in sessions if i["status"]][:3]
        )
        if not options:
            lines.append("지금 출석할 수 있는 활동이 없습니다.")
    else:
        history = clubs.applications(s.t, club, user)
        state = history[0]["state"] if history else ""
        if state:
            lines.append("최근 신청 · " + JOIN_STATE[state])
        if row["recruiting"] and state != "pending":
            options.append(s.action("가입 신청", "club_join", ref=ref))
        elif not row["recruiting"]:
            lines.append("모집 마감")
    if not options:
        options.append(s.action("다른 동아리 보기", "clubs"))
    return page(
        row["name"],
        options,
        "\n".join(filter(None, lines)),
        stage="club",
        kind="clubs",
        photo=illustration(row["field"]),
    )


def joining(s: Session, ref: str):
    member(s)
    club = clubs.find_club(s.t, UUID(ref))
    return page(
        "동아리 가입 신청",
        [s.action("신청하기", "club_send", ref=ref, submit=True)],
        club["name"] + " · 담당자가 신청을 검토한 뒤 가입이 확정됩니다.",
        [
            field("motivation", "가입 동기", "long", hint="10~500자로 입력해 주세요."),
            field(
                "consent",
                "가입 심사를 위해 이름과 가입 동기를 담당자에게 제공하는 데 동의합니다.",
                "check",
            ),
        ],
    )


def submit(s: Session, ref: str):
    user = member(s)
    if (
        s.values.get("consent") != "확인"
        or not 10 <= len(s.values.get("motivation", "").strip()) <= 500
    ):
        raise HTTPException(422, "가입 동기를 10~500자로 입력하고 동의 항목을 확인해 주세요.")
    clubs.join(
        s.t, UUID(ref), user, clubs.Join(motivation=s.values["motivation"], consent="club-join-v1")
    )
    return finished("가입 신청 완료", "회원 웹에서 심사 결과를 확인해 주세요.")


def code(s: Session, ref: str, meeting: str):
    member(s)
    return page(
        "동아리 출석",
        [s.action("출석 확인", "club_check", ref=ref, meeting=meeting, submit=True)],
        "담당자가 안내한 네 자리 코드를 입력해 주세요.",
        [field("code", "동아리 출석 코드", "number", hint="숫자 4자리")],
    )


def check(s: Session, ref: str, meeting: str):
    user = member(s)
    data = club_attendance.CodeInput.model_validate(s.values)
    status, value = club_attendance.check_in(s.t, UUID(ref), user, UUID(meeting), data.code)
    if status == 429:
        return finished("출석 코드 입력 제한", value)
    if status != 200:
        result = code(s, ref, meeting)
        result["detail"] = value
        return result
    return finished("동아리 출석 확인", club_attendance.STATUS[value])


ROUTES = {
    "clubs": listing,
    "club_detail": detail,
    "club_join": joining,
    "club_send": submit,
    "club_code": code,
    "club_check": check,
    "club_exit": lambda s: finished("확인 완료", ""),
}
