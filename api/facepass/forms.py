"""Versioned site forms. Only the organizer gets to define answer labels and options."""

import json
import os
import re
from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import Field, StringConstraints, model_validator

from . import event_queue
from .auth import Admin, admin
from .db import Scope, needed
from .resource_policy import Criterion, validate_criteria
from .schema import Data, FieldKey, FormAnswers, Label, Stamp
from .security import canonical, epoch

router = APIRouter(prefix="/v1/admin", tags=["양식과 행사"])
FormKind = Literal["signup", "room", "item"]
Photo = Literal[
    "seminar-room",
    "robot-workshop",
    "wireless-mic",
    "meeting-room",
    "dance-studio",
    "beam-projector",
    "speaker",
    "open-day",
    "video-workshop",
]
Choice = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=32, pattern=r"^[^\x00-\x1f\x7f]+$"
    ),
]


Rule = Literal["required", "optional", "hidden"]


class Question(Data):
    key: FieldKey
    label: Label
    kind: Literal["text", "long", "number", "date", "select", "check", "phone", "email"]
    hint: str = Field(default="", max_length=120, pattern=r"^[^\x00-\x1f\x7f]*$")
    options: list[Choice] = Field(default_factory=list, max_length=16)
    required: bool = Field(default=False, strict=True)
    visible: bool = Field(default=True, strict=True)

    @model_validator(mode="after")
    def validate_options(self):
        if self.kind == "select":
            if len(set(self.options)) != len(self.options) or len(self.options) < 2:
                raise ValueError("서로 다른 선택지를 두 개 이상 입력해 주세요")
        elif self.options:
            raise ValueError("선택형 문항에서만 선택지를 입력할 수 있습니다")
        return self


class FormDefinition(Data):
    revision: int = Field(ge=0, le=2147483647, strict=True)
    fields: list[Question] = Field(max_length=12)
    name_rule: Rule = "required"
    phone_rule: Rule = "required"
    instructions: str = Field(default="", max_length=400, pattern=r"^[^\x00-\x09\x0b-\x1f\x7f]*$")

    def settings(self, current: dict) -> tuple[str, str, str]:
        # Preserve settings when an older client only edits the questions.
        return tuple(
            current.get(key, getattr(self, key))
            if key not in self.model_fields_set
            else getattr(self, key)
            for key in ("name_rule", "phone_rule", "instructions")
        )

    @model_validator(mode="after")
    def validate_fields(self):
        keys = {q.key for q in self.fields}
        labels = {q.label.casefold() for q in self.fields}
        if len(keys) != len(self.fields) or len(labels) != len(self.fields):
            raise ValueError("중복 문항을 확인해 주세요")
        # Bound the encoded size, including escaped Unicode, for signed kiosk pages.
        if len(canonical(self.model_dump()["fields"])) > 12000:
            raise ValueError("양식 입력 내용을 줄여 주세요")
        return self


class Event(FormDefinition):
    wait_limit: int = Field(default=0, ge=0, le=10000, strict=True)
    group_checkin: bool = Field(default=False, strict=True)
    site_id: UUID
    name: Label
    location: Label
    starts: Stamp
    ends: Stamp
    units: int = Field(ge=1, le=100000, strict=True)
    photo: Photo | None = None
    enabled: bool = Field(default=True, strict=True)

    @model_validator(mode="after")
    def schedule(self):
        if not 0 < self.ends - self.starts <= 30 * 86400:
            raise ValueError("행사 기간을 확인해 주세요")
        return self


def active_site(ctx: Scope, site: UUID):
    row = needed(
        ctx.conn.execute(
            "SELECT enabled FROM workplaces WHERE org_id=%s AND id=%s AND deleted_at IS NULL FOR SHARE",
            (ctx.org, site),
        ).fetchone()
    )
    if not row["enabled"]:
        raise HTTPException(409, "비활성 사업장입니다")


def published(row: dict) -> dict:
    return {
        "revision": row["revision"],
        "fields": [q for q in row["fields"] if q["visible"]],
        **{key: row[key] for key in ("name_rule", "phone_rule", "instructions") if key in row},
    }


def site_form(ctx: Scope, site: UUID, kind: FormKind, *, internal=False) -> dict:
    if kind == "signup" and not ctx.contract.has("forms"):
        return {"revision": 0, "fields": []}
    row = ctx.conn.execute(
        "SELECT fields,revision,name_rule,phone_rule,instructions FROM site_forms WHERE org_id=%s AND site_id=%s AND kind=%s FOR SHARE",
        (ctx.org, site, kind),
    ).fetchone()
    if not ctx.contract.has("forms"):
        # Disabling custom forms must never make a hidden phone/name mandatory.
        return {
            "revision": 0,
            "fields": [],
            **(
                {"phone_rule": "hidden"}
                if kind == "room" and ctx.contract.has("facility_visit")
                else {}
            ),
            **({key: row[key] for key in ("name_rule", "phone_rule")} if row else {}),
        }
    if row is None:
        if kind == "room" and ctx.contract.has("facility_visit"):
            return {"revision": 0, "fields": [], "name_rule": "required", "phone_rule": "hidden"}
        fields = (
            []
            if kind == "signup"
            else [
                Question(key="f_affiliation", label="소속", kind="text").model_dump(),
                Question(key="f_purpose", label="이용 목적", kind="text").model_dump(),
            ]
        )
        return {"revision": 0, "fields": fields}
    return row if internal else published(row)


def check_answers(form: dict, submitted: FormAnswers) -> list[dict]:
    if submitted.revision != form["revision"]:
        raise HTTPException(409, "양식이 변경되었습니다. 새로고침한 뒤 다시 입력해 주세요.")
    fields = {q["key"]: q for q in form["fields"] if q["visible"]}
    if submitted.answers.keys() - fields.keys():
        raise HTTPException(422, "신청서에 없는 항목입니다.")
    result = []
    for key, q in fields.items():
        value = submitted.answers.get(key, "").strip()
        kind = q["kind"]
        if not value:
            if q["required"]:
                raise HTTPException(422, "필수 항목을 모두 입력해 주세요.")
            continue
        valid = len(value) <= (500 if kind == "long" else 80)
        if re.search(r"[\x00-\x09\x0b-\x1f\x7f]", value) or ("\n" in value and kind != "long"):
            valid = False
        if kind == "select":
            valid &= value in q["options"]
        if kind == "check":
            valid &= value == "확인"
        if kind == "phone":
            value = re.sub(r"[- ]", "", value)
            valid &= bool(re.fullmatch(r"0[0-9]{8,10}", value))
        if kind == "email":
            valid &= bool(re.fullmatch(r"[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+", value))
        if kind == "number":
            valid &= bool(re.fullmatch(r"-?[0-9]{1,12}(?:\.[0-9]{1,4})?", value))
        if kind == "date":
            try:
                valid &= date.fromisoformat(value).isoformat() == value
            except ValueError:
                valid = False
        if not valid:
            raise HTTPException(422, "응답 형식이나 선택지를 확인해 주세요.")
        result.append({**q, "value": value})
    return result


def store_signup(ctx: Scope, site: UUID, user: UUID, answers: list[dict]):
    if not answers:
        return
    nonce = os.urandom(12)
    cipher = AESGCM(ctx.cfg.derive(f"signup/v1/{ctx.org}/{site}"))
    box = nonce + cipher.encrypt(nonce, canonical(answers), user.bytes)
    ctx.conn.execute(
        "INSERT INTO signup_answers(org_id,site_id,user_id,answer_box) VALUES(%s,%s,%s,%s)",
        (ctx.org, site, user, box),
    )


@router.post("/people/{user}/sites/{site}/answers")
def signup_answers(user: UUID, site: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("people", "forms")
    ctx.allow_site(site)
    ctx.workplace(site)
    row = ctx.conn.execute(
        "SELECT answer_box FROM signup_answers WHERE org_id=%s AND site_id=%s AND user_id=%s",
        (ctx.org, site, user),
    ).fetchone()
    if not row:
        return []
    box = row["answer_box"]
    ctx.audit("signup.viewed", user, site)
    return json.loads(
        AESGCM(ctx.cfg.derive(f"signup/v1/{ctx.org}/{site}")).decrypt(
            box[:12], box[12:], user.bytes
        )
    )


@router.get("/forms/{site}/{kind}")
def read_form(site: UUID, kind: FormKind, ctx: Admin = Depends(admin)):
    ctx.contract.require("forms", "people" if kind == "signup" else kind)
    ctx.allow_site(site)
    ctx.workplace(site)
    return site_form(ctx, site, kind, internal=True)


@router.put("/forms/{site}/{kind}")
def update_form(site: UUID, kind: FormKind, data: FormDefinition, ctx: Admin = Depends(admin)):
    ctx.contract.require("forms", "people" if kind == "signup" else kind)
    ctx.allow_site(site)
    if not ctx.workplace(site, lock=True)["enabled"]:
        raise HTTPException(409, "비활성 사업장입니다")
    current = site_form(ctx, site, kind, internal=True)
    if current["revision"] != data.revision:
        raise HTTPException(409, "다른 관리자가 양식을 바꿨습니다. 다시 불러와 주세요.")
    if kind in ("item", "room"):
        sql = (
            "SELECT settings FROM rental_rules WHERE org_id=%s AND site_id=%s AND settings IS NOT NULL"
            if kind == "item"
            else "SELECT settings FROM booking_rules WHERE org_id=%s AND site_id=%s AND settings IS NOT NULL"
        )
        fields = data.model_dump()["fields"]
        for row in ctx.conn.execute(sql, (ctx.org, site)).fetchall():
            gates = row["settings"].get("conditions", {}).get("criteria", [])
            validate_criteria(fields, [Criterion.model_validate(g) for g in gates])
    settings = data.settings(current)
    if kind == "signup" and settings[:2] != ("required", "required"):
        raise HTTPException(422, "가입 시 이름은 필수이며 연락처는 추가 수집 항목에서 정하세요.")
    result = ctx.conn.execute(
        """INSERT INTO site_forms(org_id,site_id,kind,fields,name_rule,phone_rule,instructions)
        VALUES(%s,%s,%s,%s,%s,%s,%s)
        ON CONFLICT(org_id,site_id,kind) DO UPDATE SET fields=excluded.fields,revision=site_forms.revision+1,
        name_rule=excluded.name_rule,phone_rule=excluded.phone_rule,instructions=excluded.instructions
        RETURNING fields,revision,name_rule,phone_rule,instructions""",
        (ctx.org, site, kind, Jsonb(data.model_dump()["fields"]), *settings),
    ).fetchone()
    ctx.audit("form." + kind, site, site)
    return result


def events(
    ctx: Scope, site: UUID, *, internal=False, after: UUID | None = None, limit: int | None = None
):
    ctx.contract.require("visitor")
    rows = ctx.conn.execute(
        """SELECT e.id,e.site_id,e.name,e.location,e.starts,e.ends,e.units,e.enabled,e.photo,e.fields,e.revision,e.name_rule,e.phone_rule,e.instructions,
            e.wait_limit,e.group_checkin,r.registered+g.total AS registered,r.attended+g.total AS attended,
            r.waiting,g.total AS group_total
           FROM events e CROSS JOIN LATERAL (
              SELECT count(*) FILTER(WHERE a.state IN ('approved','completed')) AS registered,
                     count(*) FILTER(WHERE a.state='completed') AS attended,
                     count(*) FILTER(WHERE a.state='pending' AND a.ends>%s) AS waiting
                FROM applications a WHERE a.org_id=e.org_id AND a.site_id=e.site_id AND a.event_id=e.id
           ) r CROSS JOIN LATERAL (
              SELECT coalesce(sum(d.headcount),0) AS total FROM desk_visits d
                WHERE d.org_id=e.org_id AND d.site_id=e.site_id AND d.event_id=e.id
           ) g
           WHERE e.org_id=%s AND e.site_id=%s AND (%s OR (e.enabled AND e.ends>%s AND e.starts<=%s))
             AND (%s::uuid IS NULL OR e.id>%s)
           ORDER BY CASE WHEN %s THEN e.starts END DESC,e.id LIMIT %s""",
        (
            epoch(),
            ctx.org,
            site,
            internal,
            epoch(),
            epoch() + 365 * 86400,
            after,
            after,
            internal,
            limit,
        ),
    ).fetchall()
    if not ctx.contract.has("forms"):
        for row in rows:
            row["fields"] = []
            row.pop("instructions")
            if internal:
                row.pop("name_rule")
                row.pop("phone_rule")
    if not ctx.contract.has("frontdesk"):
        for row in rows:
            row.update(wait_limit=0, group_checkin=False)
    if internal:
        return rows
    for row in rows:
        row.pop("group_total")
        row.pop("site_id")
        row.pop("attended")
        row.update(published(row))
    if limit is None:
        rows.sort(key=lambda event: (event["starts"], event["name"]))
    return rows


@router.get("/events")
def list_events(site_id: UUID, ctx: Admin = Depends(admin)):
    ctx.allow_site(site_id)
    ctx.workplace(site_id)
    return events(ctx, site_id, internal=True)


def check_schedule(data: Event):
    if data.enabled and (data.ends <= epoch() or data.starts > epoch() + 365 * 86400):
        raise HTTPException(422, "진행 중이거나 1년 이내에 시작하는 행사를 선택해 주세요.")


@router.post("/events", status_code=201)
def create_event(data: Event, ctx: Admin = Depends(admin)):
    ctx.contract.require("visitor")
    if data.wait_limit or data.group_checkin:
        ctx.contract.require("frontdesk")
    if data.fields or data.settings({}) != ("required", "required", ""):
        ctx.contract.require("forms")
    ctx.allow_site(data.site_id)
    active_site(ctx, data.site_id)
    check_schedule(data)
    if data.revision:
        raise HTTPException(409, "새 행사 양식을 열어 주세요.")
    row = ctx.conn.execute(
        """INSERT INTO events(org_id,site_id,name,location,starts,ends,units,enabled,photo,fields,name_rule,phone_rule,instructions,wait_limit,group_checkin)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id,revision""",
        (
            ctx.org,
            data.site_id,
            data.name,
            data.location,
            data.starts,
            data.ends,
            data.units,
            data.enabled,
            data.photo,
            Jsonb(data.model_dump()["fields"]),
            *data.settings({}),
            data.wait_limit,
            data.group_checkin,
        ),
    ).fetchone()
    ctx.audit("event.created", row["id"], data.site_id)
    return row


def event_for_update(ctx: Scope, site: UUID, ref: UUID):
    return needed(
        ctx.conn.execute(
            "SELECT * FROM events WHERE org_id=%s AND site_id=%s AND id=%s FOR UPDATE",
            (ctx.org, site, ref),
        ).fetchone()
    )


def enrollment_count(ctx: Scope, site: UUID, ref: UUID) -> int:
    return event_queue.counts(ctx, site, ref)["occupied"]


@router.put("/events/{ref}")
def update_event(ref: UUID, data: Event, ctx: Admin = Depends(admin)):
    ctx.contract.require("visitor")
    if data.fields or data.settings({}) != ("required", "required", ""):
        ctx.contract.require("forms")
    site = data.site_id
    ctx.allow_site(site)
    active_site(ctx, site)
    current = event_for_update(ctx, site, ref)
    if data.revision != current["revision"]:
        raise HTTPException(409, "다른 관리자가 행사를 수정했습니다. 다시 불러와 주세요.")
    totals = event_queue.counts(ctx, site, ref)
    registered = totals["occupied"]
    if data.wait_limit or data.group_checkin:
        ctx.contract.require("frontdesk")
    custom = ctx.contract.has("frontdesk")
    wait_limit = (
        data.wait_limit
        if custom and "wait_limit" in data.model_fields_set
        else current["wait_limit"]
    )
    group_checkin = (
        data.group_checkin
        if custom and "group_checkin" in data.model_fields_set
        else current["group_checkin"]
    )
    if (registered or totals["waiting"]) and any(
        getattr(data, k) != current[k] for k in ("name", "location", "starts", "ends")
    ):
        raise HTTPException(409, "신청자가 있는 행사는 이름·장소·일시를 바꿀 수 없습니다.")
    if registered > data.units:
        raise HTTPException(409, "현재 신청 인원보다 정원이 작습니다.")
    check_schedule(data)
    row = ctx.conn.execute(
        """UPDATE events SET name=%s,location=%s,starts=%s,ends=%s,units=%s,enabled=%s,photo=%s,fields=%s,
            name_rule=%s,phone_rule=%s,instructions=%s,wait_limit=%s,group_checkin=%s,
            revision=revision+1 WHERE org_id=%s AND site_id=%s AND id=%s RETURNING id,revision""",
        (
            data.name,
            data.location,
            data.starts,
            data.ends,
            data.units,
            data.enabled,
            data.photo,
            Jsonb(data.model_dump()["fields"] if ctx.contract.has("forms") else current["fields"]),
            *(
                data.settings(current)
                if ctx.contract.has("forms")
                else (current["name_rule"], current["phone_rule"], current["instructions"])
            ),
            wait_limit,
            group_checkin,
            ctx.org,
            site,
            ref,
        ),
    ).fetchone()
    if totals["waiting"] and data.enabled:
        event_queue.promote(ctx, site, ref, epoch())
    ctx.audit("event.updated", ref, site)
    return row
