"""Native kiosk actions are short-lived, server-issued and bound to one terminal and identity."""

import hmac
import json
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import Field, StringConstraints

from .device import Terminal
from .resource_policy import KST
from .schema import Data, Digest
from .security import canonical, epoch

Text = Annotated[str, StringConstraints(max_length=500)]
Key = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,60}$")]


class Request(Data):
    request_id: UUID
    command: str = Field(default="", max_length=4000, repr=False)
    grant: Digest | None = Field(default=None, repr=False)
    values: dict[Key, Text] = Field(default_factory=dict, max_length=40, repr=False)


def when(seconds: int):
    return datetime.fromtimestamp(seconds, KST).strftime("%m월 %d일 %H시 %M분")


def number(value: str, label: str, low=1, high=100000):
    if re.fullmatch("[0-9]{1,6}", value) and low <= int(value) <= high:
        return int(value)
    raise HTTPException(422, f"{label} 항목에 {low}부터 {high}까지 숫자를 입력해 주세요.")


def field(key: str, label: str, kind="text", *, required=True, initial="", hint="", options=None):
    return {
        "key": key,
        "label": label,
        "type": kind,
        "required": required,
        "initial": initial,
        "hint": hint,
        "options": options or [],
    }


def page(title: str, actions: list, detail="", fields=None, *, stage="", kind="", photo=""):
    return {
        "title": title,
        "detail": detail,
        "actions": actions,
        "fields": fields or [],
        "finished": False,
        **({"stage": stage} if stage else {}),
        **({"kind": kind} if kind else {}),
        **({"photo": photo} if photo else {}),
    }


def finished(title: str, detail: str, ticket=""):
    return {**page(title, [], detail), "finished": True, "ticket": ticket}


def ticket_digest(t: Terminal, code: str):
    return t.cfg.mac("desk-ticket", t.org.bytes + t.site.bytes + code.encode())


@dataclass
class Session:
    t: Terminal
    data: Request
    account: dict | None

    @property
    def member(self) -> UUID | None:
        return self.account["user_id"] if self.account else None

    @property
    def values(self):
        return self.data.values

    @property
    def nonce(self):
        return self.t.cfg.mac(
            "desk-nonce", self.t.org.bytes + self.t.actor.bytes + self.data.request_id.bytes
        ).hex()

    def ticket(self, prefix: str):
        raw = self.t.cfg.mac("desk-code", self.nonce.encode())
        return f"{prefix}{int.from_bytes(raw, 'big') % 100000000000:011d}"

    def signature(self, text: str):
        return self.t.cfg.mac(
            "desk-action",
            self.t.org.bytes
            + self.t.site.bytes
            + self.t.actor.bytes
            + (self.data.grant or "-").encode()
            + text.encode(),
        ).hex()

    def action(self, label: str, route: str, detail="", *, submit=False, graphic="", **args):
        # Commands contain no submitted answers, secrets or user-supplied labels.
        text = canonical(
            jsonable_encoder(
                {
                    "route": route,
                    "expires": epoch() + 300,
                    "revision": self.t.contract.revision,
                    "args": args,
                }
            )
        ).decode()
        return {
            "label": label,
            "detail": detail,
            "submit": submit,
            **({"graphic": graphic} if graphic else {}),
            "command": self.signature(text) + "." + text,
        }

    def read(self):
        if not self.data.command:
            return "home", {}
        mac, _, text = self.data.command.partition(".")
        if not hmac.compare_digest(mac.encode(), self.signature(text).encode()):
            raise HTTPException(403, "접수 화면을 다시 열어 주세요.")
        cmd = json.loads(text)
        if cmd["expires"] <= epoch() or cmd["revision"] != self.t.contract.revision:
            raise HTTPException(
                409, "신청 시간이 끝났거나 설정이 바뀌었습니다. 다시 시작해 주세요."
            )
        return cmd["route"], cmd["args"]
