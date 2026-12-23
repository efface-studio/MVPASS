"""Server-to-server authorization code flow. Never use profile attributes as identifiers."""

import base64
import hashlib
import json
import os
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlencode

from .oauth_clients import Client
from .security import Settings

AUTH = {
    "naver": "https://nid.naver.com/oauth2.0/authorize",
    "kakao": "https://kauth.kakao.com/oauth/authorize",
    "google": "https://accounts.google.com/o/oauth2/v2/auth",
}
TOKEN = {
    "naver": ("nid.naver.com", "/oauth2.0/token"),
    "kakao": ("kauth.kakao.com", "/oauth/token"),
    "google": ("oauth2.googleapis.com", "/token"),
}
PROFILE = {
    "naver": ("openapi.naver.com", "/v1/nid/me"),
    "kakao": ("kapi.kakao.com", "/v2/user/me"),
    "google": ("openidconnect.googleapis.com", "/v1/userinfo"),
}
HOSTS = frozenset(host for host, _ in (*TOKEN.values(), *PROFILE.values()))


class ExchangeError(Exception):
    pass


def encoded(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def verifier(cfg: Settings, state: str) -> str:
    return encoded(cfg.mac("member-pkce/v1", state.encode("ascii")))


def authorize(cfg: Settings, app: Client, state: str) -> str:
    fields = {
        "client_id": app.key,
        "redirect_uri": app.redirect,
        "response_type": "code",
        "state": state,
    }
    if app.provider == "google":
        fields.update(scope="openid", prompt="select_account")
    if app.provider in ("google", "kakao"):
        digest = hashlib.sha256(verifier(cfg, state).encode("ascii")).digest()
        fields.update(code_challenge=encoded(digest), code_challenge_method="S256")
    return AUTH[app.provider] + "?" + urlencode(fields)


def fetch(endpoint: tuple[str, str], *, form: dict | None = None, token: str | None = None) -> dict:
    # Do not follow redirects, trust proxy environment variables or log the body.
    host, path = endpoint
    if host not in HOSTS:
        raise ExchangeError
    headers = {"Accept": "application/json"}
    body = None
    if form:
        headers["Content-Type"] = "application/x-www-form-urlencoded;charset=utf-8"
        body = urlencode(form)
    if token:
        headers["Authorization"] = "Bearer " + token
    if os.getenv("FP_OAUTH_TUNNEL") == "1":
        conn = HTTPSConnection("oauth-relay", 8443, timeout=5)
        conn.set_tunnel(host, 443)
    else:
        conn = HTTPSConnection(host, timeout=5)
    try:
        conn.request("POST" if form else "GET", path, body, headers)
        response = conn.getresponse()
        if response.status != 200:
            raise ExchangeError
        raw = response.read(65537)
        if len(raw) > 65536:
            raise ExchangeError
        value = json.loads(raw)
        if not isinstance(value, dict) or "error" in value:
            raise ExchangeError
        return value
    except (OSError, HTTPException, ValueError, RecursionError) as exc:
        raise ExchangeError from exc
    finally:
        conn.close()


def identity(cfg: Settings, app: Client, code: str, state: str) -> str:
    # Consume only a fresh code for our own client and provider-specific redirect.
    fields = {
        "grant_type": "authorization_code",
        "client_id": app.key,
        "code": code,
        "redirect_uri": app.redirect,
    }
    if app.secret:
        fields["client_secret"] = app.secret
    if app.provider == "naver":
        fields["state"] = state
    else:
        fields["code_verifier"] = verifier(cfg, state)
    issued = fetch(TOKEN[app.provider], form=fields)
    token = issued.get("access_token")
    if (
        not isinstance(token, str)
        or not 1 <= len(token) <= 8192
        or not token.isascii()
        or not token.isprintable()
        or " " in token
        or str(issued.get("token_type", "")).lower() != "bearer"
    ):
        raise ExchangeError
    result = fetch(PROFILE[app.provider], token=token)
    if app.provider == "kakao":
        number = result.get("id")
        if type(number) is not int or number <= 0:
            raise ExchangeError
        return str(number)
    if app.provider == "naver":
        if result.get("resultcode") != "00" or not isinstance(result.get("response"), dict):
            raise ExchangeError
        subject = result["response"].get("id")
    else:
        subject = result.get("sub")
    if (
        not isinstance(subject, str)
        or not 1 <= len(subject) <= 255
        or not subject.isascii()
        or not subject.isprintable()
        or " " in subject
    ):
        raise ExchangeError
    return subject
