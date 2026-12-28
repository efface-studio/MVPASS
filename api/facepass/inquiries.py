"""Sales inquiries on the public site and the separate operator-only inbox."""

import json
import os
import re
import unicodedata
from ipaddress import ip_address, ip_network
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from psycopg import Connection
from pydantic import UUID4, Field, StrictBool, field_validator

from . import sheets
from .features import Plan
from .platform_console import Operator, operator
from .schema import Data
from .security import Settings, canonical

router = APIRouter(tags=["도입 문의"])
Status = Literal["new", "active", "closed"]
Interest = Literal[
    "attendance",
    "face",
    "events",
    "rooms",
    "rentals",
    "booking",
    "sites",
    "visits",
    "waitlist",
    "reports",
    "clubs",
    "custom",
    "website",
    "consultation",
]


class Inquiry(Data):
    request_id: UUID4
    organization: str = Field(min_length=1, max_length=100)
    category: Literal["youth", "public", "education", "company", "nonprofit", "other"]
    name: str = Field(min_length=1, max_length=60)
    email: str = Field(min_length=5, max_length=254)
    phone: str = Field(min_length=8, max_length=32)
    scale: Literal["under100", "100_499", "500_999", "1000_plus", "undecided"]
    timeline: Literal["soon", "quarter", "half", "later", "undecided"]
    interests: list[Interest] = Field(min_length=1, max_length=14)
    plan: Plan | None = None
    months: Literal[12, 36] | None = None
    message: str = Field(min_length=5, max_length=2000)
    language: Literal["ko", "en", "zh", "ja"]
    consent: StrictBool

    @field_validator("organization", "name", "email", "phone", "message", mode="before")
    @classmethod
    def clean(cls, value, info):
        if not isinstance(value, str):
            raise ValueError("문자열이 필요합니다.")
        # Accept spaces from pasted names and addresses in all four locales.
        value = "".join(" " if unicodedata.category(c) == "Zs" else c for c in value.strip())
        extra = "\n\r\t" if info.field_name == "message" else ""
        if any((not c.isprintable() and c not in extra) for c in value):
            raise ValueError("입력 내용을 확인해 주세요.")
        return value

    @field_validator("organization", "name", "message")
    @classmethod
    def meaningful(cls, value: str):
        if not any(c.isalnum() for c in value):
            raise ValueError("입력 내용을 확인해 주세요.")
        return value

    @field_validator("email")
    @classmethod
    def valid_email(cls, value: str):
        local, _, domain = value.rpartition("@")
        parts = domain.split(".")
        if (
            not re.fullmatch(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}", local)
            or local.startswith(".")
            or local.endswith(".")
            or ".." in local
            or len(parts) < 2
            or not re.fullmatch(r"[a-zA-Z]{2,63}", parts[-1])
            or any(
                not re.fullmatch(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?", part)
                for part in parts
            )
        ):
            raise ValueError("이메일을 확인해 주세요.")
        return local + "@" + domain.lower()

    @field_validator("phone")
    @classmethod
    def valid_phone(cls, value: str):
        digits = re.sub(r"[ ()-]", "", value)
        if not re.fullmatch(r"\+?[0-9]{8,15}", digits) or len(set(digits.lstrip("+"))) < 2:
            raise ValueError("전화번호를 확인해 주세요.")
        return digits

    @field_validator("interests")
    @classmethod
    def unique(cls, value):
        if len(set(value)) != len(value):
            raise ValueError("필요한 기능을 확인해 주세요.")
        return value

    @field_validator("consent")
    @classmethod
    def accepted(cls, value):
        if not value:
            raise ValueError("동의가 필요합니다.")
        return value


class Change(Data):
    revision: int = Field(strict=True, gt=0, le=2**31 - 1)
    status: Status


def check_site(request: Request, cfg: Settings):
    # The local Next proxy forwards requests to a loopback port. In production
    # the gateway preserves Host and only the two public hosts can submit.
    host = request.headers.get("host", "").lower()
    allowed = {cfg.origin}
    if cfg.tenant_domain:
        if host not in (cfg.tenant_domain, "www." + cfg.tenant_domain):
            raise HTTPException(404, "홈페이지 주소를 확인해 주세요.")
        allowed = {"https://" + host}
    elif (
        urlsplit(cfg.origin).hostname not in ("127.0.0.1", "localhost")
        and host != urlsplit(cfg.origin).netloc
    ):
        raise HTTPException(404, "홈페이지 주소를 확인해 주세요.")
    if request.headers.get("origin") not in allowed:
        raise HTTPException(403, "홈페이지에서 문의를 접수해 주세요.")
    if int(request.headers["content-length"]) > 24576:
        raise HTTPException(413, "문의 내용이 너무 깁니다.")


def source(request: Request) -> str:
    # The production origin is reachable only through the Cloudflare tunnel.
    address = request.client.host if request.client else ""
    if request.app.state.settings.tenant_domain:
        address = request.headers.get("cf-connecting-ip", address)
    try:
        ip = ip_address(address)
        return str(ip_network((ip, 64), strict=False)) if ip.version == 6 else str(ip)
    except ValueError:
        return "unknown"


def throttle(conn: Connection, cfg: Settings, channel: str, value: str, cap: int):
    bucket = cfg.mac("inquiry-limit/" + channel, value.encode())
    row = conn.execute(
        """INSERT INTO control.attempts (bucket,attempts,reset_at)
           VALUES (%s,1,now()+interval '15 minutes')
           ON CONFLICT (bucket) DO UPDATE SET attempts=control.attempts.attempts+1
           RETURNING attempts""",
        (bucket,),
    ).fetchone()
    if row["attempts"] > cap:
        raise HTTPException(429, "잠시 후 다시 시도해 주세요.", headers={"Retry-After": "900"})


@router.post("/v1/inquiries", status_code=201)
def submit(data: Inquiry, request: Request):
    cfg: Settings = request.app.state.settings
    check_site(request, cfg)
    control = request.app.state.control
    if control is None:
        raise HTTPException(503, "도입 문의 접수를 일시적으로 사용할 수 없습니다.")
    details = canonical(data.model_dump(exclude={"request_id", "consent"}))
    digest = cfg.mac("inquiry-retry/v1", data.request_id.bytes + details)
    with control.connection() as conn:
        # A retried POST may have lost only the response. Serialize identical
        # retries without leaking whether an email or phone has been seen.
        conn.execute(
            "SELECT pg_advisory_xact_lock(%s)", (int.from_bytes(digest[:8], "big", signed=True),)
        )
        prior = conn.execute(
            "SELECT receipt FROM control.inquiries WHERE retry_digest=%s", (digest,)
        ).fetchone()
        if prior:
            return {"receipt": prior["receipt"]}
        conn.execute("DELETE FROM control.attempts WHERE reset_at<=now()")
        throttle(conn, cfg, "network", source(request), 24)
        throttle(conn, cfg, "email", data.email.casefold(), 4)
        throttle(conn, cfg, "phone", data.phone, 4)
        ref = uuid4()
        nonce = os.urandom(12)
        box = AESGCM(cfg.derive("inquiries/v1"))
        ciphertext = nonce + box.encrypt(nonce, details, ref.bytes)
        receipt = "MP-" + os.urandom(6).hex().upper()
        conn.execute(
            """INSERT INTO control.inquiries(id,receipt,retry_digest,details,consent_version)
               VALUES(%s,%s,%s,%s,1)""",
            (ref, receipt, digest, ciphertext),
        )
    return {"receipt": receipt}


def view(row: dict, cfg: Settings, *, detail=False):
    result = {
        k: row[k]
        for k in (
            "id",
            "receipt",
            "status",
            "revision",
            "created_at",
            "updated_at",
            "expires_at",
            "handler",
        )
    }
    if row["details"] is None:
        return result
    packet = row["details"]
    box = AESGCM(cfg.derive("inquiries/v1"))
    info = json.loads(box.decrypt(packet[:12], packet[12:], row["id"].bytes))
    if detail:
        return {**result, **info, "consent_version": row["consent_version"]}
    return {
        **result,
        **{k: info[k] for k in ("organization", "category", "interests", "timeline", "plan")},
    }


COLUMNS = """SELECT q.id,q.receipt,q.status,q.revision,q.details,q.consent_version,
                 q.created_at,q.updated_at,q.expires_at,u.login AS handler
             FROM control.inquiries q LEFT JOIN control.operators u ON u.id=q.updated_by
             WHERE q.expires_at>now()"""


@router.get("/v1/platform/inquiries")
def inbox(
    request: Request,
    status: Status | None = None,
    receipt: str | None = Query(None, pattern=r"^MP-[0-9A-F]{12}$"),
    offset: int = Query(0, ge=0, le=1000000),
    ctx: Operator = Depends(operator),
    excel: bool = False,
):
    counts = {"new": 0, "active": 0, "closed": 0}
    for row in ctx.conn.execute(
        """SELECT status,count(*) AS n FROM control.inquiries WHERE expires_at>now()
           AND (%s::text IS NULL OR receipt=%s) GROUP BY status""",
        (receipt, receipt),
    ):
        counts[row["status"]] = row["n"]
    rows = ctx.conn.execute(
        COLUMNS
        + """ AND (%s::text IS NULL OR q.status=%s) AND (%s::text IS NULL OR q.receipt=%s)
        ORDER BY q.created_at DESC,q.id DESC LIMIT %s OFFSET %s""",
        (
            status,
            status,
            receipt,
            receipt,
            sheets.FETCH_ROWS if excel else 20,
            0 if excel else offset,
        ),
    )
    items = [view(row, request.app.state.settings) for row in rows]
    if excel:
        return sheets.operator_file(ctx, "inquiries", items)
    return {"counts": counts, "items": items}


def record(ctx: Operator, ref: UUID, action: str):
    ctx.conn.execute(
        "INSERT INTO control.inquiry_access(inquiry_id,operator_id,action) VALUES (%s,%s,%s)",
        (ref, ctx.id, action),
    )


@router.get("/v1/platform/inquiries/{ref}")
def detail(ref: UUID, request: Request, ctx: Operator = Depends(operator)):
    row = ctx.conn.execute(COLUMNS + " AND q.id=%s FOR SHARE OF q", (ref,)).fetchone()
    if not row:
        raise HTTPException(404, "접수 내역을 찾을 수 없습니다.")
    record(ctx, ref, "read")
    return view(row, request.app.state.settings, detail=True)


@router.put("/v1/platform/inquiries/{ref}/status")
def change(ref: UUID, data: Change, ctx: Operator = Depends(operator)):
    # Closing ends the purpose for processing. Only the receipt, status,
    # audit data and the anonymous retry digest remain until expiry.
    row = ctx.conn.execute(
        """UPDATE control.inquiries SET status=%s, updated_by=%s,
           details=CASE WHEN %s='closed' THEN NULL ELSE details END,
           updated_at=now(),revision=revision+1
           WHERE id=%s AND revision=%s AND status<>'closed' AND expires_at>now()
           RETURNING id,status,revision""",
        (data.status, ctx.id, data.status, ref, data.revision),
    ).fetchone()
    if not row:
        raise HTTPException(409, "이미 변경되거나 종료된 문의입니다. 새로고침해 주세요.")
    record(ctx, ref, data.status)
    return row
