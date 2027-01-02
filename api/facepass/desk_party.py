"""Collect a conditional room roster without putting private details in signed commands."""

import re
from uuid import UUID, uuid4

from cryptography.exceptions import InvalidTag
from fastapi import HTTPException
from pydantic import ValidationError

from . import desk_envelope, room_party
from .desk_ui import Session, field, page
from .security import epoch

EXPIRED = "동반자 입력 시간이 끝났거나 다른 신청을 시작했습니다. 인원부터 다시 선택해 주세요."
LIFETIME = 300


def clear(s: Session):
    t = s.t
    t.conn.execute(
        "DELETE FROM room_party_drafts WHERE org_id=%s AND site_id=%s AND device_id=%s",
        (t.org, t.site, t.actor),
    )


def context(s: Session, key: dict):
    return "party/" + s.signature(f"{key['id']}/{key['version']}")


def begin(s: Session, options: room_party.Policy, settings: str, args: dict):
    options.require_available(s.t)
    if not 2 <= args["quantity"] <= options.maximum + 1:
        raise HTTPException(422, f"동반자는 최대 {options.maximum}명까지 입력해 주세요.")
    key = {"id": str(uuid4()), "version": 1}
    body = {
        "args": args,
        "entries": [],
        "settings": settings,
        "policy": options.model_dump(mode="json"),
    }
    t = s.t
    t.conn.execute(
        """INSERT INTO room_party_drafts(org_id,site_id,device_id,ref,sealed,expires_at)
          VALUES(%s,%s,%s,%s,%s,%s)
          ON CONFLICT(org_id,site_id,device_id) DO UPDATE SET ref=excluded.ref,
          version=1,sealed=excluded.sealed,expires_at=excluded.expires_at""",
        (
            t.org,
            t.site,
            t.actor,
            key["id"],
            desk_envelope.seal(s, body, context(s, key)),
            epoch() + LIFETIME,
        ),
    )
    return roles(s, key, 0, body=body)


def read(s: Session, key: dict):
    t = s.t
    t.contract.require("room", "room_rules")
    row = t.conn.execute(
        """SELECT sealed FROM room_party_drafts
       WHERE org_id=%s AND site_id=%s AND device_id=%s AND ref=%s AND version=%s AND expires_at>%s
       FOR UPDATE""",
        (t.org, t.site, t.actor, UUID(key["id"]), key["version"], epoch()),
    ).fetchone()
    if not row:
        raise HTTPException(409, EXPIRED)
    try:
        return desk_envelope.unseal(s, row["sealed"], context(s, key))
    except (InvalidTag, ValueError) as exc:
        raise HTTPException(409, EXPIRED) from exc


def positions(body: dict, index: int):
    count = body["args"]["quantity"] - 1
    if index < 0 or index >= count or index > len(body["entries"]):
        raise HTTPException(409, EXPIRED)
    return f"동반자 {index + 1} / {count}"


def roles(s: Session, draft: dict, index: int, *, body: dict | None = None):
    body = body or read(s, draft)
    options = room_party.Policy.model_validate(body["policy"])
    acts = []
    for role, label in room_party.ROLES.items():
        for method in options.methods(role):
            member = method == "member"
            title = label + " · 회원 확인" if member else label
            acts.append(
                s.action(
                    title,
                    "party_fields",
                    "참여 번호 12자리" if member else "간편 입력",
                    draft=draft,
                    index=index,
                    role=role,
                    verified=member,
                )
            )
    if index:
        acts.append(s.action("앞사람 수정", "party_role", draft=draft, index=index - 1))
    instructions = ["신청자를 제외한 동반자의 역할을 선택해 주세요."]
    if options.youth_per_leader:
        instructions.append(
            f"청소년 {options.youth_per_leader}명마다 동반 인솔자 1명이 필요합니다."
        )
    return page(positions(body, index), acts, "\n".join(instructions))


def fields(s: Session, draft: dict, index: int, role: room_party.Role, verified: bool):
    body = read(s, draft)
    title = positions(body, index) + " · " + room_party.ROLES[role]
    options = room_party.Policy.model_validate(body["policy"])
    if verified:
        prompts = [field("code", "참여 번호", "secret", hint="회원 웹에서 발급한 숫자 12자리")]
        tip = "동반 회원이 이 공간과 역할을 선택해 발급한 참여 번호를 입력하세요."
    else:
        choices = {
            "name": field("name", "이름"),
            "phone": field("phone", "연락처", "phone", hint="숫자만 입력해 주세요."),
            "band": field("band", "연령대", "select", options=list(room_party.BANDS.values())),
        }
        prompts = [choices[k] for k in options.fields(role)]
        tip = (
            "동반자가 허락한 정보만 입력해 주세요. 신청 종료 후 최대 30일 보관합니다."
            if prompts
            else "동반자 역할을 확인해 주세요."
        )
    return page(
        title,
        [
            s.action(
                "확인",
                "party_save",
                submit=True,
                draft=draft,
                index=index,
                role=role,
                verified=verified,
            ),
            s.action("역할 다시 선택", "party_role", draft=draft, index=index),
        ],
        tip,
        prompts,
    )


def save(s: Session, draft: dict, index: int, role: room_party.Role, verified: bool):
    body = read(s, draft)
    positions(body, index)
    options = room_party.Policy.model_validate(body["policy"])
    data = {k: v.strip() for k, v in s.values.items() if v.strip()}
    if set(data) != ({"code"} if verified else set(options.fields(role))):
        raise HTTPException(422, "동반자에 필요한 항목만 입력해 주세요.")
    if "band" in data:
        lookup = {v: k for k, v in room_party.BANDS.items()}
        if data["band"] not in lookup:
            raise HTTPException(422, "연령대를 선택해 주세요.")
        data["band"] = lookup[data["band"]]
    for name in ("code", "phone"):
        if name in data:
            data[name] = re.sub(r"[- ]", "", data[name])
    try:
        entry = room_party.Entry.model_validate(dict(data, role=role))
    except ValidationError as exc:
        raise HTTPException(422, "동반자의 이름, 연락처 또는 참여 번호를 확인해 주세요.") from exc
    entry.check(options)
    entries = body["entries"]
    if entry.code and any(
        i != index and v.get("code") == entry.code for i, v in enumerate(entries)
    ):
        raise HTTPException(422, "이미 입력한 참여 번호입니다.")
    entries[index : index + 1] = [entry.model_dump(exclude_none=True)]
    key = dict(draft, version=draft["version"] + 1)
    t = s.t
    t.conn.execute(
        """UPDATE room_party_drafts SET version=%s,sealed=%s,expires_at=%s
       WHERE org_id=%s AND site_id=%s AND device_id=%s AND ref=%s AND version=%s""",
        (
            key["version"],
            desk_envelope.seal(s, body, context(s, key)),
            epoch() + LIFETIME,
            t.org,
            t.site,
            t.actor,
            draft["id"],
            draft["version"],
        ),
    )
    if len(entries) < body["args"]["quantity"] - 1:
        return roles(s, key, len(entries), body=body), None
    return None, dict(body["args"], draft=key)


def completed(s: Session, draft: dict, ref: str, quantity: int, settings: str) -> room_party.Roster:
    body = read(s, draft)
    if (
        body["args"]["ref"] != ref
        or body["args"]["quantity"] != quantity
        or body["settings"] != settings
    ):
        raise HTTPException(409, "대관 규칙이 바뀌었습니다. 장소를 다시 선택해 주세요.")
    return room_party.Roster(
        entries=body["entries"], confirmed=s.values.get("party_confirmed") == "확인"
    )


def review(s: Session, draft: dict, offset=0):
    body = read(s, draft)
    actions = [
        s.action(
            f"{n + 1} · {room_party.ROLES[item['role']]}" + (" (회원)" if "code" in item else ""),
            "party_role",
            draft=draft,
            index=n,
        )
        for n, item in enumerate(body["entries"])
        if offset <= n < offset + 6
    ]
    if offset:
        actions.append(s.action("이전 명단", "party_review", draft=draft, offset=offset - 6))
    if len(body["entries"]) > offset + 6:
        actions.append(s.action("다음 명단", "party_review", draft=draft, offset=offset + 6))
    actions.append(s.action("신청서로 돌아가기", "form", **body["args"], draft=draft))
    return page(
        "동반자 수정", actions, "수정할 동반자를 선택해 주세요. 이름과 번호는 표시되지 않습니다."
    )
