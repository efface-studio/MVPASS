"""Serve only signed terminal operations on native LAN TLS or the production gateway."""

import re
from urllib.parse import urlsplit

from starlette.datastructures import Headers
from starlette.responses import Response

from .main import create_app

_device = create_app(devices_only=True)
_OPERATION = re.compile(r"/v1/device/[a-z][a-z-]*")


async def dispatch(scope, receive, send, *, behind_gateway=False):
    if scope["type"] == "lifespan":
        return await _device(scope, receive, send)
    if scope["type"] == "websocket":
        return await send({"type": "websocket.close", "code": 1008})
    if (
        scope["type"] == "http"
        and scope["method"] == "POST"
        and _OPERATION.fullmatch(scope["path"])
        and not scope["query_string"]
    ):
        if behind_gateway:
            # Only Caddy has a route to this private listener from outside the Mac.
            # Caddy replaces the protocol and does not forward browser credentials.
            headers = Headers(scope=scope)
            origin = _device.state.settings.device_origin
            if (
                origin
                and headers.getlist("host") == [urlsplit(origin).netloc]
                and headers.getlist("x-forwarded-proto") == ["https"]
                and "origin" not in headers
                and "cookie" not in headers
            ):
                return await _device({**scope, "scheme": "https"}, receive, send)
        elif scope["scheme"] == "https":
            return await _device(scope, receive, send)
    await Response(status_code=404)(scope, receive, send)


async def app(scope, receive, send):
    """Native TLS only. Never trust proxy headers on a LAN."""
    await dispatch(scope, receive, send)


async def gateway(scope, receive, send):
    """Internal-only reverse proxy listener. No host port is published."""
    await dispatch(scope, receive, send, behind_gateway=True)
