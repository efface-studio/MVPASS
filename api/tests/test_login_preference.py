"""No long-lived credentials are copied to web storage. Only cookie persistence varies."""

import os
import secrets

import pytest

from facepass import auth, members, platform_console
from facepass.manage import create_operator
from facepass.security import epoch
from tests.support import ADMIN
from tests.test_platform_console import BASE
from tests.test_web_members import Browser


@pytest.mark.parametrize("scope", ["admin", "platform", "member"])
def test_cookie_choice_rotation_and_revocation(trial, scope):
    t = trial
    client = t.http
    headers = {}
    if scope == "platform":
        if not os.getenv("FP_CONTROL_URL"):
            pytest.skip("운영자 테스트 DB 필요")
        path, cookie = BASE, platform_console.COOKIE
        credentials = {"login": "qa-" + secrets.token_hex(9), "password": secrets.token_urlsafe(24)}
        create_operator(credentials["login"], credentials["password"])
    elif scope == "member":
        path, cookie = "/v1/member", members.COOKIE
        web = Browser(t).active()
        credentials = web.auth
        headers = {"x-organization": t.slug}
    else:
        path, cookie = ADMIN, auth.COOKIE
        credentials = {"organization": t.slug, "login": "owner", "password": t.password}

    assert (
        client.post(
            path + "/login", headers=headers, json={**credentials, "auto_login": "false"}
        ).status_code
        == 422
    )
    old = None
    duration = None
    for choice in (None, False, True):
        body = credentials if choice is None else {**credentials, "auto_login": choice}
        result = client.post(path + "/login", json=body, headers=headers)
        assert result.status_code == 200
        value = result.headers["set-cookie"]
        assert (
            "HttpOnly" in value and "samesite=strict" in value.lower() and f"Path={path}" in value
        )
        assert "Domain" not in value and "Expires=" not in value
        assert ("Max-Age=" in value) == (choice is not False)
        assert credentials["password"] not in result.text
        if duration is None:
            duration = int(value.split("Max-Age=")[1].split(";")[0])
        assert abs(result.json()["expires_at"] - epoch() - duration) <= 2
        if scope == "platform":
            assert duration == platform_console.LIFETIME
        assert client.get(path + "/me", headers=headers).status_code == 200
        if old:
            assert (
                client.get(
                    path + "/me", headers={**headers, "cookie": f"{cookie}={old}"}
                ).status_code
                == 401
            )
        old = client.cookies[cookie]

    assert (
        client.post(
            path + "/logout", headers={**headers, "x-csrf": result.json()["csrf"]}
        ).status_code
        == 204
    )
    assert cookie not in client.cookies
    assert (
        client.get(path + "/me", headers={**headers, "cookie": f"{cookie}={old}"}).status_code
        == 401
    )
