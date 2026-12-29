"""Signed, native front desk. Never issue browser cookies, read contacts or grant access."""

import hmac
import re
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from . import (
    applications,
    desk_center,
    desk_clubs,
    desk_envelope,
    desk_party,
    forms,
    resource_changes,
    terminal_members,
)
from . import desk_applications as intake
from . import desk_visits as visits
from .db import needed
from .desk_ui import Request, Session, field, finished, number, page, ticket_digest, when
from .device import Terminal, terminal
from .schema import SignedReply
from .security import canonical, epoch

router = APIRouter(prefix="/v1/device", tags=["현장 접수"])


SERVICE_NOTES = {
    "room": "장소와 이용 시간을 선택하세요.",
    "visitor": "참여할 행사를 골라 신청하세요.",
    "item": "물품과 수량을 선택해 대여하세요.",
}


def home(s: Session):
    t = s.t
    if t.contract.has("room"):
        desk_party.clear(s)
    opts = []
    if t.contract.has("frontdesk"):
        _, cfg = visits.config(t, t.site)
        if s.member:
            active = visits.current_visit(t, s.member)
            if active:
                opts.append(
                    s.action(
                        "퇴장하기",
                        "depart",
                        when(active["entered"]) + " 입장",
                        graphic="guest",
                        ref=active["id"],
                    )
                )
            elif cfg.member_visits:
                opts.append(
                    s.action("회원 입장", "party", "방문 인원을 등록하세요.", graphic="guest")
                )
        elif cfg.guest_visits or cfg.groups:
            opts.append(
                s.action(
                    "비회원·단체 입장"
                    if cfg.groups and cfg.guest_visits
                    else "단체 입장"
                    if cfg.groups
                    else "비회원 입장",
                    "party",
                    "방문 인원을 등록하세요.",
                    graphic="guest",
                )
            )
    center = t.contract.has("facility_visit")
    if center:
        desk_center.clear(s)
        opts.append(
            s.action(
                intake.NAMES["room"],
                "center_identify",
                "공간 이용 · 예약 방문 · 이용 종료",
                graphic="room",
            )
        )
    if t.contract.has("kiosk_join") and t.workplace_row["signup_open"] and not s.member:
        opts.append(
            s.action("회원가입", "center_signup", "휴대전화 없이 가입합니다.", graphic="guest")
        )
    opts.extend(
        s.action(intake.NAMES[k], "list", SERVICE_NOTES.get(k, ""), graphic=k, kind=k)
        for k in t.contract.kinds
        if k != "room" or not center
    )
    if s.member and t.contract.has("clubs", "member"):
        opts.append(s.action("동아리", "clubs", "가입 신청 · 활동 출석", graphic="clubs"))
    if t.contract.kinds or t.contract.has("frontdesk"):
        if s.member:
            opts.append(
                s.action(
                    "내 신청 내역", "mine", "예약 확인 · 취소 · 수령 · 반납", graphic="history"
                )
            )
        else:
            opts.append(
                s.action(
                    "접수번호로 조회", "lookup", "신청 확인 · 이용 처리 · 퇴장", graphic="history"
                )
            )
    if not opts:
        raise HTTPException(403, "회원 확인이 필요합니다.")
    return page(
        "현장 접수",
        opts,
        (s.account["name"] + "님 · " if s.account and not center else "") + t.workplace_row["name"],
        stage="intake",
    )


def party(s: Session, event: str | None = None):
    t = s.t
    t.contract.require("frontdesk")
    revision, cfg = visits.config(t, t.site)
    now = epoch()
    event_revision = 0
    if event:
        t.contract.require("visitor")
        row = forms.event_for_update(t, t.site, UUID(event))
        if (
            not row["group_checkin"]
            or not row["enabled"]
            or not row["starts"] <= now < row["ends"]
            or s.member
        ):
            raise HTTPException(409, "현장 인원 접수를 받지 않습니다.")
        detail = (
            row["name"]
            + " · 현장 참석 인원만 기록합니다. 이미 신청한 분은 본인 내역에서 확인해 주세요."
        )
        event_revision = row["revision"]
    else:
        if (s.member and not cfg.member_visits) or (
            not s.member and not (cfg.guest_visits or cfg.groups)
        ):
            raise HTTPException(409, "현재 입장 접수가 중지되었습니다.")
        detail = (
            f"이용 종료 시 퇴장 처리를 해 주세요. 입장 {cfg.duration}분 후 자동으로 종료됩니다."
        )
        if cfg.capacity:
            detail += f"\n현재 {max(0, cfg.capacity - visits.occupied(t, t.site, now))}명 더 입장할 수 있습니다."
    fields = []
    if not s.member:
        minimum = 1 if event or cfg.guest_visits else 2
        if cfg.groups:
            fields.append(
                field(
                    "count",
                    "전체 인원",
                    "number",
                    initial=str(minimum),
                    hint=f"{minimum}~{cfg.max_party}명",
                )
            )
        if cfg.demographics:
            detail += (
                "\n연령·성별 인원은 선택 사항입니다. 입력할 경우 전체 인원과 합계를 맞춰 주세요."
            )
            fields.extend(
                field(f"count{i}", label, "number", required=False)
                for i, label in enumerate(visits.COLUMNS)
            )
    label = "참석 인원 등록" if event else "입장하기"
    return page(
        "행사 인원 접수" if event else "입장 확인",
        [
            s.action(
                label,
                "enter",
                submit=True,
                event=event,
                revision=revision,
                event_revision=event_revision,
            )
        ],
        detail,
        fields,
    )


def enter(s: Session, event: str | None, revision: int, event_revision: int):
    count = number(s.values.get("count", "1"), "전체 인원", 1, 1000)
    parts = [s.values.get(f"count{i}", "") for i in range(len(visits.COLUMNS))]
    distribution = [number(item or "0", "인원", 0, 1000) for item in parts] if any(parts) else None
    code = s.ticket("1") if not s.member and not event else ""
    result = visits.enter(
        s.t,
        s.data.request_id,
        s.member,
        UUID(event) if event else None,
        count,
        distribution,
        ticket_digest(s.t, code) if code else None,
        revision,
        event_revision,
    )
    if event:
        return finished("참석 등록 완료", f"{count}명을 행사 참석자로 기록했습니다.")
    return finished(
        "입장 완료", f"{count}명 · {when(result['expires'])}까지 이용할 수 있습니다.", code
    )


def depart(s: Session, ref: str):
    s.t.contract.require("frontdesk")
    # Guest actions are issued only after ticket verification, and are bound
    # to this terminal. A member action additionally verifies its owner.
    if s.member:
        active = visits.current_visit(s.t, s.member)
        if not active or str(active["id"]) != ref:
            raise HTTPException(409, "입장 정보를 확인해 주세요.")
    done = visits.leave(s.t, s.t.site, UUID(ref))
    return finished("퇴장 완료", f"{done['headcount']}명이 퇴장했습니다.")


def lookup(s: Session):
    return page(
        "비회원 내역",
        [s.action("확인하기", "find", submit=True)],
        "입장하거나 신청할 때 받은 12자리 접수번호를 입력하세요.",
        [field("ticket", "접수번호", "secret", hint="숫자 12자리")],
        stage="lookup",
        kind="history",
    )


def find(s: Session):
    t = s.t
    if s.member:
        raise HTTPException(403, "비회원 접수번호입니다.")
    code = re.sub("[- ]", "", s.values.get("ticket", ""))
    bucket = t.cfg.mac("desk-lookup", t.org.bytes + t.actor.bytes)
    # Failures are returned rather than raised so the rate limit is committed.
    if terminal_members.attempts(t, bucket) > 8:
        return finished("조회 횟수 초과", "잠시 후 다시 시도하거나 담당자에게 문의하세요.")
    digest = ticket_digest(t, code) if re.fullmatch("[12][0-9]{11}", code) else None
    result = None
    if digest and code.startswith("1") and t.contract.has("frontdesk"):
        row = t.conn.execute(
            """SELECT id,entered,expires,headcount FROM desk_visits
            WHERE org_id=%s AND site_id=%s AND ticket_digest=%s AND member_id IS NULL
            AND departed IS NULL AND expires>%s""",
            (t.org, t.site, digest, epoch()),
        ).fetchone()
        if row:
            result = page(
                "이용 중",
                [s.action("퇴장하기", "depart", ref=row["id"])],
                f"{row['headcount']}명 · {when(row['entered'])} 입장\n{when(row['expires'])} 자동 종료",
            )
    elif digest and code.startswith("2"):
        row = t.conn.execute(
            """SELECT * FROM applications WHERE org_id=%s AND site_id=%s AND ticket_digest=%s
            AND source='kiosk' AND member_user IS NULL AND kind=ANY(%s) AND
            (ends>%s OR state='in_use')""",
            (t.org, t.site, digest, t.contract.kinds, epoch() - applications.KEEP),
        ).fetchone()
        if row:
            result = details(s, row)
    if result:
        t.conn.execute("DELETE FROM login_limits WHERE org_id=%s AND bucket=%s", (t.org, bucket))
        return result
    return page(
        "접수번호를 확인해 주세요",
        [s.action("다시 입력", "lookup")],
        "이 사업장에서 조회 가능한 번호가 없습니다. 번호를 잊었다면 담당자에게 문의하세요.",
    )


def mine(s: Session, offset: int = 0):
    t = s.t
    if not s.member:
        raise HTTPException(403, "회원 확인이 필요합니다.")
    rows = t.conn.execute(
        """SELECT id,kind,state,starts,ends,event_id,event_name,resource_name,pickup_until,deadline
        FROM applications WHERE org_id=%s AND site_id=%s AND member_user=%s AND kind=ANY(%s)
        AND (ends>%s OR state='in_use') ORDER BY (state='in_use') DESC,submitted_at DESC,id LIMIT 9 OFFSET %s""",
        (t.org, t.site, s.member, t.contract.kinds, epoch() - applications.KEEP, offset),
    ).fetchall()
    opts = [
        s.action(
            r["event_name"] or r["resource_name"] or intake.NAMES[r["kind"]],
            "details",
            when(r["starts"]) + " · " + intake.STATES[applications.status(r, epoch())],
            graphic=r["kind"],
            ref=r["id"],
        )
        for r in rows[:8]
    ]
    if len(rows) > 8:
        opts.append(s.action("다음 목록", "mine", offset=offset + 8))
    return page(
        "내 신청 내역",
        opts,
        "이용을 마친 신청은 30일까지 확인할 수 있습니다." if opts else "신청 내역이 없습니다.",
        stage="history",
        kind="history",
    )


def owned(s: Session, ref: str):
    t = s.t
    return needed(
        t.conn.execute(
            """SELECT * FROM applications WHERE org_id=%s AND site_id=%s AND id=%s
        AND (member_user=%s OR (%s::uuid IS NULL AND member_user IS NULL AND source='kiosk' AND ticket_digest IS NOT NULL))
        AND kind=ANY(%s) FOR UPDATE""",
            (t.org, t.site, UUID(ref), s.member, s.member, t.contract.kinds),
        ).fetchone()
    )


def can_attend(s: Session, row: dict, now: int):
    return (
        row["event_id"]
        and row["starts"] <= now < row["ends"]
        and s.t.contract.has("frontdesk")
        and visits.config(s.t, s.t.site)[1].event_attendance
    )


def details(s: Session, row: dict):
    now = epoch()
    result = applications.summary(row, now, s.t)
    state = result["state"]
    opts = []

    def add(label, op):
        opts.append(s.action(label, "confirm", ref=row["id"], version=row["version"], op=op))

    if result.get("self_start"):
        add("물품 수령" if row["kind"] == "item" else "이용 시작", "start")
    if result.get("self_finish"):
        add("물품 반납" if row["kind"] == "item" else "이용 종료", "finish")
    if result.get("self_extend") and result.get("extensions_left"):
        add(f"{result['extension_minutes']}분 연장", "extend")
    if state == "approved" and can_attend(s, row, now):
        add("행사 참석 확인", "attend")
    if (
        state in ("pending", "approved", "waiting")
        and result.get("cancel_allowed", True)
        and (not result.get("cancel_until") or result["cancel_until"] > now)
        and (not row["event_id"] or row["ends"] > now)
    ):
        add("신청 취소", "cancel")
    if not opts:
        opts.append(s.action("접수 메뉴", "home"))
    return page(
        intake.STATES[state], opts, intake.receipt(result), stage="summary", kind=row["kind"]
    )


def handle(s: Session, ref: str, version: int, op: str, *, confirm=False):
    row = owned(s, ref)
    if version != row["version"]:
        raise HTTPException(409, "신청 내역이 바뀌었습니다. 다시 확인해 주세요.")
    if not confirm:
        label = {
            "start": "이용 시작",
            "finish": "이용 종료",
            "extend": "이용 연장",
            "attend": "행사 참석",
            "cancel": "신청 취소",
        }[op]
        return page(
            label + " 확인",
            [
                s.action(label + " 확정", "handle", ref=ref, version=version, op=op),
                s.action("돌아가기", "details", ref=ref),
            ],
            intake.receipt(applications.summary(row, epoch(), s.t)),
            stage="confirm",
            kind=row["kind"],
        )
    if op in ("attend", "cancel"):
        if op == "attend" and not can_attend(s, row, epoch()):
            raise HTTPException(409, "현재 이 행사에 참석 처리를 할 수 없습니다.")
        result = applications.transition(s.t, row, op, public=True)
    else:
        result = resource_changes.adjust(
            s.t, row, resource_changes.Adjustment(action=op, version=version), "kiosk"
        )
    title = {
        "start": "이용 시작",
        "finish": "반납 완료" if row["kind"] == "item" else "이용 종료",
        "extend": "연장 완료",
        "attend": "참석 확인 완료",
        "cancel": "취소 완료",
    }[op]
    return finished(title, intake.receipt(result))


ROUTES = {
    **desk_center.ROUTES,
    **desk_clubs.ROUTES,
    "home": home,
    "party": party,
    "enter": enter,
    "depart": depart,
    "lookup": lookup,
    "find": find,
    "mine": mine,
    "details": lambda s, ref: details(s, owned(s, ref)),
    "confirm": handle,
    "handle": lambda s, **kw: handle(s, confirm=True, **kw),
    "list": intake.catalog,
    "prepare": intake.prepare,
    "choose": intake.choose,
    "slots": intake.slots,
    "calendar": intake.calendar_page,
    "form": intake.form,
    "party_role": desk_party.roles,
    "party_fields": desk_party.fields,
    "party_save": intake.next_guest,
    "party_review": desk_party.review,
    "submit": intake.submit,
}


def dispatch(t: Terminal, data: Request):
    now = epoch()
    stamp = t.cfg.mac("desk-request", canonical(data.model_dump(mode="json")))
    result = t.conn.execute(
        """SELECT stamp,revision,outcome,expires FROM desk_results
        WHERE org_id=%s AND site_id=%s AND device_id=%s AND request_id=%s""",
        (t.org, t.site, t.actor, data.request_id),
    ).fetchone()
    s = Session(t, data, None)
    if result:
        if (
            result["expires"] <= now
            or result["revision"] != t.contract.revision
            or not hmac.compare_digest(result["stamp"], stamp)
        ):
            raise HTTPException(409, "이전 요청과 일치하지 않습니다. 새로 시작해 주세요.")
        saved = result["outcome"]
        if "sealed" in saved:
            saved = desk_envelope.unseal(s, saved["sealed"], "result/" + str(data.request_id))
        if saved.get("ticket"):
            saved["ticket"] = s.ticket(saved["ticket"])
        return saved
    if data.grant:
        s.account = terminal_members.identity(t, data.grant)
    route, args = s.read()
    if route in desk_center.signup.ROUTES:
        t.contract.require("kiosk_join", "member")
    elif route in desk_center.ROUTES:
        t.contract.require("facility_visit", "member", "room")
        if route in {"center_add", "center_add_save", "center_toggle"}:
            t.contract.require("facility_party")
    output = ROUTES[route](s, **args)
    if output["finished"]:
        if data.grant:
            terminal_members.forget(t, data.grant)
        # A lost response may be retried with a fresh signed nonce and the same
        # request ID. Never persist the receipt number or the user's answers.
        cache = {**output, "ticket": output["ticket"][:1]}
        if output.get("stage") == "center-enrolled":
            cache = {"sealed": desk_envelope.seal(s, cache, "result/" + str(data.request_id))}
        t.conn.execute(
            "DELETE FROM desk_results WHERE org_id=%s AND site_id=%s AND expires<=%s",
            (t.org, t.site, now),
        )
        t.conn.execute(
            """INSERT INTO desk_results(org_id,site_id,device_id,request_id,stamp,expires,revision,outcome)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""",
            (
                t.org,
                t.site,
                t.actor,
                data.request_id,
                stamp,
                now + 300,
                t.contract.revision,
                Jsonb(cache),
            ),
        )
    return output


@router.post("/desk", response_model=SignedReply)
def desk(data: Request, t: Terminal = Depends(terminal)):
    terminal_members.valid_device(t)
    terminal_members.require_intake(t)
    try:
        with t.conn.transaction():
            result = dispatch(t, data)
    except (ValidationError, ValueError):
        return t.reply("rejected", reason="입력한 날짜, 시간, 수량과 필수 항목을 확인해 주세요.")
    except HTTPException as exc:
        if exc.status_code not in (404, 409, 422, 429):
            raise
        return t.reply("rejected", reason=exc.detail)
    return t.reply("desk", page=result)
