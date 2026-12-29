"""Room-only identity checks on a signed kiosk. A typed lookup grants no login."""

import re
from uuid import UUID, uuid4

from fastapi import HTTPException

from . import applications, center_intervals
from . import center_members as members
from . import center_spaces as spaces
from . import center_usage as use
from . import desk_center_signup as signup
from .db import needed
from .desk_ui import Session, field, finished, page, when
from .security import epoch

PAGE = 10


def clear(s: Session):
    t = s.t
    t.conn.execute(
        "DELETE FROM center_drafts WHERE org_id=%s AND site_id=%s AND device_id=%s",
        (t.org, t.site, t.actor),
    )


def identify(s: Session):
    t = s.t
    t.contract.require("facility_visit", members.CENTER, "member", "room")
    clear(s)
    if s.member:
        return confirm(s, spaces.people(t, t.site, epoch(), user=s.member))
    rules = t.contract.operations
    options = []
    if rules.number_lookup:
        options.append(
            s.action("회원번호", "center_search", "회원번호 8자리로 확인합니다.", method="number")
        )
    if rules.birth_lookup:
        options.append(
            s.action(
                "이름과 생년월일",
                "center_search",
                "가입한 이름과 생년월일로 확인합니다.",
                method="name",
            )
        )
    if t.contract.has("kiosk_join") and t.workplace_row["signup_open"]:
        options.append(s.action("회원가입", "center_signup", "휴대전화 없이 가입할 수 있어요."))
    if not options:
        return finished("회원 확인이 필요합니다", "이전 화면에서 회원 확인 후 다시 선택해 주세요.")
    return page(rules.room_title, options, "예약을 확인하거나 이용을 시작할 수 있습니다.")


def check_method(s: Session, method: str):
    rules = s.t.contract.operations
    if not {"number": rules.number_lookup, "name": rules.birth_lookup}.get(method):
        raise HTTPException(403, "현재 사용할 수 없는 확인 방식입니다.")


def search(s: Session, method: str):
    check_method(s, method)
    fields = (
        [field("center_number", "회원번호", "number", hint="숫자 8자리")]
        if method == "number"
        else [
            field("center_name", "이름", hint="가입한 이용자의 이름을 입력해 주세요."),
            field("center_birth", "생년월일", "number", hint="예시 20110409 · 숫자 8자리"),
        ]
    )
    return page(
        "회원 확인",
        [
            s.action("확인하기", "center_match", submit=True, method=method),
            s.action("다른 방법 선택", "center_identify"),
        ],
        "본인 정보만 입력해 주세요.",
        fields,
    )


def number(value: str):
    if not re.fullmatch(r"[0-9]{8}", value):
        raise HTTPException(422, "회원번호를 숫자 8자리로 입력해 주세요.")
    return value


def match(s: Session, method: str):
    t = s.t
    t.contract.require("facility_visit", members.CENTER, "room", "member")
    check_method(s, method)
    if s.member:
        return identify(s)
    v = s.values
    if method == "number":
        criteria = {"numbers": [number(v.get("center_number", ""))]}
    else:
        birth = signup.birth_value(v.get("center_birth", "")).isoformat()
        criteria = {"lookup": members.lookup_key(t, t.site, v.get("center_name", ""), birth)}
    return confirm(s, spaces.people(t, t.site, epoch(), **criteria))


def confirm(s: Session, rows: list[dict]):
    t = s.t
    bucket = t.cfg.mac("center-lookup", t.org.bytes + t.site.bytes + t.actor.bytes)
    if len(rows) != 1:
        # Return a page instead of rolling back failed lookups. Repeated
        # failures never reveal whether an account is pending, revoked or absent.
        t.conn.execute(
            """INSERT INTO login_limits(org_id,bucket,attempts,reset_at)
               VALUES (%s,%s,1,now()+interval '1 minute')
               ON CONFLICT(org_id,bucket) DO UPDATE SET attempts=CASE WHEN login_limits.reset_at<=now()
               THEN 1 ELSE login_limits.attempts+1 END, reset_at=CASE WHEN login_limits.reset_at<=now()
               THEN excluded.reset_at ELSE login_limits.reset_at END""",
            (t.org, bucket),
        )
    if t.conn.execute(
        """SELECT 1 FROM login_limits WHERE org_id=%s AND bucket=%s AND reset_at>now() AND attempts>=8""",
        (t.org, bucket),
    ).fetchone():
        return finished(
            "잠시 후 다시 시도해 주세요",
            "입력한 정보가 여러 번 일치하지 않았습니다. 직원에게 문의해 주세요.",
        )
    if len(rows) != 1:
        return page(
            "회원 확인이 필요해요",
            [s.action("다시 확인", "center_identify")],
            "가입이 확정된 회원만 이용할 수 있어요. 동명이인은 회원번호를 사용해 주세요. 승인 대기 중이면 담당자에게 문의하세요.",
        )
    row = rows[0]
    actions = [s.action("네, 본인이에요", "center_rooms", subject=row["subject"])]
    if not s.member:
        actions.append(s.action("아니요, 다시 찾기", "center_identify"))
    else:
        actions.append(s.action("아니요, 종료하기", "center_stop"))
    return page(
        "본인이 맞으신가요?",
        actions,
        f"{spaces.mask(row['name'])} 님 · 회원번호 ***{row['number'][3:5]}***\n본인이 맞으면 공간을 선택해 주세요.",
        stage="center-confirm",
    )


def person(s: Session, subject: str):
    t = s.t
    row = spaces.by_subjects(t, t.site, epoch(), [UUID(subject)])[0]
    if s.member and s.member != row["user_id"]:
        raise HTTPException(403, "회원 확인을 다시 진행해 주세요.")
    return row


def rooms(s: Session, subject: str, offset: int = 0):
    t = s.t
    user = person(s, subject)
    now = epoch()
    assets = t.conn.execute(
        """SELECT id,name,kind,units,archived,enabled,photo,center_category,center_max_hours FROM resources
        WHERE org_id=%s AND site_id=%s AND kind='room' AND enabled AND NOT archived
        ORDER BY name,id LIMIT %s OFFSET %s""",
        (t.org, t.site, PAGE + 1, offset),
    ).fetchall()
    opts = []
    units = center_intervals.lookup(t, t.site, [asset["id"] for asset in assets[:PAGE]])
    for asset in assets[:PAGE]:
        choice = use.location(t, t.site, asset, user, now, units)
        options = s.action(
            asset["name"],
            "center_select",
            f"{spaces.category(asset)} · 권장 {asset['units']}명 · 최대 {spaces.max_hours(asset)}시간",
            ref=asset["id"],
            subject=subject,
        )
        opts.append(
            {
                **options,
                "availability": choice.label,
                "photo": asset["photo"] or "",
                "unavailable": choice.mode == "closed",
            }
        )
    if offset:
        opts.append(s.action("이전 공간", "center_rooms", subject=subject, offset=offset - PAGE))
    if len(assets) > PAGE:
        opts.append(s.action("다음 공간", "center_rooms", subject=subject, offset=offset + PAGE))
    return page(
        "이용할 공간을 선택하세요" if assets else "현재 이용할 공간이 없어요",
        opts,
        t.workplace_row["name"]
        + f" · 예약 시작 {t.contract.operations.release_minutes}분 안에 방문을 확인해 주세요.",
        stage="catalog",
        kind="room",
    )


def select(s: Session, subject: str, ref: str, offset: int = 0):
    t = s.t
    user = person(s, subject)
    asset = applications.resource_lock(t, t.site, UUID(ref))
    choice = use.location(t, t.site, asset, user, epoch())
    if choice.mode == "closed":
        return page(
            asset["name"],
            [s.action("공간 다시 선택", "center_rooms", subject=subject)],
            choice.label,
        )
    if choice.mode == "finish":
        return page(
            "이용을 종료할까요?",
            [
                s.action("이용 종료", "center_finish", subject=subject, ref=choice.ref),
                s.action("계속 이용하기", "center_stop"),
            ],
            asset["name"],
            stage="confirm",
        )
    if choice.mode == "booked":
        return start(s, subject, ref, choice.until, str(choice.ref))
    offset = min(offset, max(0, (len(choice.ends) - 1) // PAGE * PAGE))
    actions = [
        s.action(f"{use.hm(end)}까지", "center_group", subject=subject, ref=ref, until=end)
        for end in choice.ends[offset : offset + PAGE]
    ]
    if offset:
        actions.append(
            s.action("이전 시간", "center_select", subject=subject, ref=ref, offset=offset - PAGE)
        )
    if offset + PAGE < len(choice.ends):
        actions.append(
            s.action("다음 시간", "center_select", subject=subject, ref=ref, offset=offset + PAGE)
        )
    return page(asset["name"], actions, "지금부터 이용할 수 있어요. 종료 시각을 선택해 주세요.")


def start(s: Session, subject: str, ref: str, until: int, booking: str | None = None):
    t = s.t
    user = person(s, subject)
    clear(s)
    row = t.conn.execute(
        """INSERT INTO center_drafts(org_id,site_id,device_id,ref,expires_at,resource_id,booking_id,until_at,subjects)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
        (
            t.org,
            t.site,
            t.actor,
            uuid4(),
            epoch() + 300,
            UUID(ref),
            UUID(booking) if booking else None,
            until,
            [user["subject"]],
        ),
    ).fetchone()
    return roster(s, row)


def current(s: Session, draft: str, version: int):
    t = s.t
    row = t.conn.execute(
        """SELECT * FROM center_drafts WHERE org_id=%s AND site_id=%s AND device_id=%s
           AND ref=%s AND version=%s AND expires_at>%s FOR UPDATE""",
        (t.org, t.site, t.actor, UUID(draft), version, epoch()),
    ).fetchone()
    if not row:
        raise HTTPException(
            409, "이용자 확인 시간이 끝났거나 명단이 바뀌었습니다. 다시 시작해 주세요."
        )
    person(s, str(row["subjects"][0]))
    return row


def args(row: dict):
    return {"draft": row["ref"], "version": row["version"]}


def roster(s: Session, row: dict, offset: int = 0):
    t = s.t
    picked = spaces.by_subjects(t, t.site, epoch(), row["subjects"])
    if not t.contract.has("facility_party"):
        return page(
            "이용자 확인",
            [s.action("이용 시각 확인", "center_summary", **args(row))],
            f"{spaces.mask(picked[0]['name'])} 님 · 1명",
        )
    planned = use.expected(t, t.site, row["booking_id"]) if row["booking_id"] else []
    visitors = {r["subject"]: r for r in planned if not r["leader"] and r["name"]}
    visitors.update({r["subject"]: r for r in picked[1:]})
    people = list(visitors.values())
    offset = min(offset, max(0, (len(people) - 1) // PAGE * PAGE))
    actions = []
    for attendee in people[offset : offset + PAGE]:
        included = attendee["subject"] in row["subjects"]
        name = f"{spaces.mask(attendee['name'])} · ***{attendee['number'][3:5]}***"
        actions.append(
            s.action(
                ("참석 취소 · " if included else "참석 추가 · ") + name,
                "center_toggle",
                subject=attendee["subject"],
                offset=offset,
                **args(row),
            )
        )
    if offset:
        actions.append(s.action("이전 명단", "center_people", offset=offset - PAGE, **args(row)))
    if len(people) > offset + PAGE:
        actions.append(s.action("다음 명단", "center_people", offset=offset + PAGE, **args(row)))
    if len(picked) < t.contract.operations.party_limit:
        actions.append(s.action("동반 회원 추가", "center_add", **args(row)))
    actions.append(s.action(f"실제 이용자 {len(picked)}명 확인", "center_summary", **args(row)))
    lead = spaces.mask(picked[0]["name"])
    title = "예약 방문" if planned else "현장 이용"
    note = (
        f"예약 {len(planned)}명 · " if planned else ""
    ) + f"실제 {len(picked)}명 · 대표 {lead} 님"
    return page(
        title + " · 실제 이용자",
        actions,
        note + "\n함께 온 회원만 추가하세요. 예약 명단은 자동으로 집계되지 않아요.",
    )


def update(s: Session, row: dict, subjects: list[UUID], offset: int = 0):
    t = s.t
    spaces.ensure_size(t, len(subjects))
    spaces.by_subjects(t, t.site, epoch(), subjects)
    result = needed(
        t.conn.execute(
            """UPDATE center_drafts SET subjects=%s,version=version+1
           WHERE org_id=%s AND site_id=%s AND device_id=%s AND ref=%s RETURNING *""",
            (subjects, t.org, t.site, t.actor, row["ref"]),
        ).fetchone()
    )
    return roster(s, result, offset)


def toggle(s: Session, subject: str, offset: int, **kw):
    row = current(s, **kw)
    subjects = row["subjects"]
    selected = UUID(subject)
    if selected == subjects[0]:
        raise HTTPException(422, "대표자는 명단에서 제외할 수 없습니다.")
    if selected in subjects:
        subjects.remove(selected)
    else:
        subjects.append(selected)
    return update(s, row, subjects, offset)


def add(s: Session, **kw):
    current(s, **kw)
    return page(
        "동반 회원 확인",
        [
            s.action("명단에 추가", "center_add_save", submit=True, **kw),
            s.action("명단으로 돌아가기", "center_people", **kw),
        ],
        "함께 온 회원의 이름과 회원번호를 모두 입력하세요.",
        [
            field("center_name", "이름"),
            field("center_number", "회원번호", "number", hint="숫자 8자리"),
        ],
    )


def add_save(s: Session, **kw):
    t = s.t
    row = current(s, **kw)
    code = number(s.values.get("center_number", ""))
    matches = spaces.people(t, t.site, epoch(), numbers=[code])
    if not matches or matches[0]["name"] != members.person_name(s.values.get("center_name", "")):
        raise HTTPException(409, "이름과 회원번호를 확인해 주세요.")
    return update(s, row, [*row["subjects"], matches[0]["subject"]])


def summary(s: Session, **kw):
    row = current(s, **kw)
    t = s.t
    asset = applications.resource_lock(t, t.site, row["resource_id"])
    picked = spaces.by_subjects(t, t.site, epoch(), row["subjects"])
    names = " · ".join(spaces.mask(r["name"]) for r in picked[:20])
    if len(picked) > 20:
        names += f" 외 {len(picked) - 20}명"
    return page(
        asset["name"] + " 이용 확인",
        [
            s.action("이용 시작", "center_arrive", **kw),
            s.action("명단 수정", "center_people", **kw),
        ],
        f"{when(row['until_at'])}까지 · 실제 이용 {len(picked)}명\n{names}",
        stage="confirm",
    )


def arrive(s: Session, **kw):
    row = current(s, **kw)
    use.register(
        s.t, row["resource_id"], row["booking_id"], row["until_at"], row["subjects"], s.nonce
    )
    clear(s)
    return finished(
        "공간 이용 시작",
        f"실제 {len(row['subjects'])}명 · {when(row['until_at'])}까지\n나가실 때 같은 메뉴에서 이용을 종료해 주세요.",
    )


def finish(s: Session, ref: str, subject: str):
    t = s.t
    person(s, subject)
    result = use.finish(t, t.site, UUID(ref), subject=UUID(subject))
    return finished("이용 종료", result["name"] + " · " + when(result["ends"]))


ROUTES = {
    **signup.ROUTES,
    "center_identify": identify,
    "center_search": search,
    "center_match": match,
    "center_rooms": rooms,
    "center_select": select,
    "center_group": start,
    "center_toggle": toggle,
    "center_people": lambda s, offset=0, **kw: roster(s, current(s, **kw), offset),
    "center_add": add,
    "center_add_save": add_save,
    "center_summary": summary,
    "center_arrive": arrive,
    "center_finish": finish,
    "center_stop": lambda s: finished("확인을 종료했습니다.", "처음부터 다시 시작해 주세요."),
}
