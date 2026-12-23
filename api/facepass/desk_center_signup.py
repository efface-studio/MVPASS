"""Signed kiosk enrollment, including a route without a phone."""

import json
import os
import re

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException

from . import center_members as members
from . import membership
from .desk_applications import questions
from .desk_ui import Session, field, finished, page
from .security import b64, canonical, decode, epoch


def seal(s: Session, body: dict, context: str):
    prefix = os.urandom(12)
    aes = AESGCM(s.t.cfg.derive(f"center-desk/{context}/{s.t.org}/{s.t.site}"))
    return b64(prefix + aes.encrypt(prefix, canonical(body), s.t.actor.bytes))


def unseal(s: Session, value: str, context: str):
    packet = decode(value)
    aes = AESGCM(s.t.cfg.derive(f"center-desk/{context}/{s.t.org}/{s.t.site}"))
    return json.loads(aes.decrypt(packet[:12], packet[12:], s.t.actor.bytes))


def setup(s: Session):
    t = s.t
    t.contract.require("kiosk_join", members.CENTER, "member", "kiosk")
    if s.member or not t.workplace_row["signup_open"]:
        raise HTTPException(409, "현재 이 지점에서 신규 가입을 받지 않습니다.")
    return membership.open_form(t, t.site)


def birth_value(value: str):
    if not re.fullmatch("[0-9]{8}", value):
        raise HTTPException(422, "생년월일은 연도부터 숫자 8자리로 입력해 주세요.")
    try:
        return members.birthday(f"{value[:4]}-{value[4:6]}-{value[6:]}")
    except ValueError as exc:
        raise HTTPException(422, "생년월일의 연도, 월, 일을 확인해 주세요.") from exc


def signup(s: Session):
    setup(s)
    return page(
        s.t.contract.operations.signup_title,
        [s.action("다음", "center_signup_info", submit=True)],
        "휴대전화 없이 가입할 수 있어요. 보호자가 아닌 실제 이용자의 생년월일을 입력해 주세요.",
        [field("center_birth", "생년월일", "number", hint="예시 20110409 · 숫자 8자리")],
    )


def info(s: Session):
    form = setup(s)
    birth = birth_value(s.values.get("center_birth", ""))
    rules = s.t.contract.operations
    child = members.age(birth, members.today(epoch())) < rules.guardian_age
    payload = seal(
        s, {"birth": birth.isoformat(), "child": child, "revision": form["revision"]}, "signup"
    )
    fields = [
        field("center_name", "실제 이용자 이름"),
        field("center_gender", "성별", "select", options=["남", "여"]),
        field("center_resident", f"{rules.area} 거주 여부", "select", options=["예", "아니요"]),
        *questions(s, {**form, "name_rule": "hidden", "phone_rule": "hidden"}),
        field("center_login", "아이디", hint="영문, 숫자, 마침표, 하이픈, 밑줄"),
        field(
            "center_password",
            "비밀번호",
            "secret",
            hint="8자리 이상 · 다른 사람이 보지 않도록 주의하세요.",
        ),
        field("center_repeat", "비밀번호 확인", "secret"),
    ]
    note = f"회원 확인과 시설 이용 실적을 위해 이름·생년월일·성별·{rules.area} 거주 여부와 계정 정보를 탈퇴 시까지 처리합니다. 동의를 거부하면 가입이 제한됩니다."
    if child:
        fields += [
            field("guardian_name", "법정대리인 이름"),
            field("guardian_relation", "이용자와의 관계"),
            field("agreed", "법정대리인으로서 개인정보 수집·이용에 동의합니다.", "check"),
        ]
        note += f"\n법정대리인이 직접 입력해 주세요. 보호자 이름·관계·동의 이력을 함께 보관합니다. {rules.pending_days}일 안에 증빙을 확인하지 못하면 신청 정보가 삭제됩니다."
    else:
        fields.append(field("agreed", "본인의 개인정보 수집·이용에 동의합니다.", "check"))
    return page(
        "법정대리인 동의" if child else "회원 정보",
        [
            s.action(
                "승인 신청" if child else "회원가입 완료",
                "center_signup_save",
                submit=True,
                payload=payload,
            )
        ],
        note,
        fields,
    )


def save(s: Session, payload: str):
    setup(s)
    args = unseal(s, payload, "signup")
    v = s.values
    if v.get("agreed") != "확인":
        raise HTTPException(422, "개인정보 수집·이용 동의를 확인해 주세요.")
    if v.get("center_password") != v.get("center_repeat"):
        raise HTTPException(422, "비밀번호가 일치하지 않습니다.")
    if v.get("center_resident") not in ("예", "아니요"):
        raise HTTPException(422, f"{s.t.contract.operations.area} 거주 여부를 선택해 주세요.")
    guardian = None
    if args["child"]:
        guardian = members.Guardian(
            name=v.get("guardian_name", ""),
            relationship=v.get("guardian_relation", ""),
            agreed=True,
        )
    profile = members.Profile(
        birth=args["birth"],
        area=s.t.contract.operations.area,
        pending_days=s.t.contract.operations.pending_days,
        gender=v.get("center_gender", ""),
        resident=v["center_resident"] == "예",
        consent="guardian" if guardian else "self",
        guardian=guardian,
        notice=members.NOTICE,
    )
    data = membership.Signup.model_validate(
        {
            "site_id": s.t.site,
            "login": v.get("center_login"),
            "password": v.get("center_password"),
            "name": v.get("center_name"),
            "consent": "web-members-v1",
            "center": profile,
            "form": {
                "revision": args["revision"],
                "answers": {k: x for k, x in v.items() if k.startswith("f_")},
            },
        }
    )
    result = membership.register(s.t, data, "kiosk")
    if result["state"] == "pending":
        return finished(
            "가입 승인 대기",
            "담당자가 법정대리인 동의 증빙을 확인하면 가입이 확정됩니다. 승인 후 로그인해 회원번호를 확인해 주세요.",
        )
    return {
        **finished(
            "회원가입 완료",
            f"회원번호 {result['number']}\n회원 웹의 내 정보에서도 확인할 수 있습니다.",
        ),
        "stage": "center-enrolled",
    }


ROUTES = {"center_signup": signup, "center_signup_info": info, "center_signup_save": save}
