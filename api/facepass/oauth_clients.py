"""One set of web application credentials, editable only by the platform operator."""

import json
import os
from dataclasses import dataclass
from typing import Annotated, Literal

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field, StringConstraints, model_validator

from .platform_console import Operator, operator
from .schema import Data
from .security import Settings, canonical

Provider = Literal["naver", "kakao", "google"]
PROVIDERS: tuple[Provider, ...] = ("naver", "kakao", "google")
router = APIRouter(prefix="/v1/platform/oauth", tags=["간편 로그인 설정"])


def callback(cfg: Settings, provider: Provider) -> str:
    return f"{cfg.origin}/v1/member/oauth/{provider}/callback"


def box(cfg: Settings) -> AESGCM:
    return AESGCM(cfg.derive("social-client/v1"))


Credential = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=512, pattern=r"^[!-~]+$")
]


class Change(Data):
    revision: int = Field(strict=True, ge=0, le=2**53 - 1)
    enabled: bool = Field(strict=True)
    client_id: Credential | None = Field(None, repr=False)
    client_secret: Credential | None = Field(None, repr=False)
    clear: bool = Field(False, strict=True)

    @model_validator(mode="after")
    def complete(self):
        if (self.clear and (self.enabled or self.client_id)) or (
            self.client_secret and not self.client_id
        ):
            raise ValueError("등록 정보를 확인하세요.")
        return self


def options(ctx: Operator, cfg: Settings):
    rows = ctx.conn.execute("""SELECT provider,credentials IS NOT NULL AS configured,enabled,revision,updated_at
       FROM control.oauth_clients""").fetchall()
    return [
        {**row, "callback": callback(cfg, provider)}
        for provider in PROVIDERS
        for row in rows
        if row["provider"] == provider
    ]


@router.get("")
def settings(request: Request, ctx: Operator = Depends(operator)):
    return options(ctx, request.app.state.settings)


@router.put("/{provider}")
def update(provider: Provider, data: Change, request: Request, ctx: Operator = Depends(operator)):
    cfg = request.app.state.settings
    if not cfg.tenant_domain:
        raise HTTPException(409, "기관 도메인을 먼저 설정해 주세요.")
    row = ctx.conn.execute(
        "SELECT credentials, revision FROM control.oauth_clients WHERE provider=%s FOR UPDATE",
        (provider,),
    ).fetchone()
    if not row or row["revision"] != data.revision:
        raise HTTPException(409, "로그인 설정이 변경되었습니다. 새로고침 후 다시 시도해 주세요.")
    credentials = row["credentials"]
    if data.clear:
        credentials = None
    elif data.client_id:
        if provider != "kakao" and not data.client_secret:
            raise HTTPException(422, "Client Secret을 입력해 주세요.")
        nonce = os.urandom(12)
        credentials = nonce + box(cfg).encrypt(
            nonce, canonical([data.client_id, data.client_secret]), provider.encode()
        )
    if data.enabled and not credentials:
        raise HTTPException(422, "로그인 키를 먼저 등록해 주세요.")
    ctx.conn.execute(
        """UPDATE control.oauth_clients SET credentials=%s,enabled=%s,revision=revision+1,updated_at=now()
        WHERE provider=%s""",
        (credentials, data.enabled, provider),
    )
    action = (
        "removed"
        if data.clear
        else "updated"
        if data.client_id
        else "enabled"
        if data.enabled
        else "disabled"
    )
    ctx.audit(f"oauth.{provider}.{action}")
    return options(ctx, cfg)


@dataclass(frozen=True, repr=False)
class Client:
    provider: Provider
    revision: int
    key: str
    secret: str | None
    redirect: str


def client(request: Request, provider: Provider) -> Client:
    cfg = request.app.state.settings
    control = request.app.state.control
    if cfg.tenant_domain and control is not None:
        with control.connection() as conn:
            row = conn.execute(
                "SELECT revision,credentials FROM control.oauth_clients WHERE provider=%s AND enabled",
                (provider,),
            ).fetchone()
        if row:
            sealed = row["credentials"]
            key, secret = json.loads(box(cfg).decrypt(sealed[:12], sealed[12:], provider.encode()))
            return Client(provider, row["revision"], key, secret, callback(cfg, provider))
    raise HTTPException(403, "이 로그인 방법은 현재 이용할 수 없습니다.")
