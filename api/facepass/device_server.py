"""Optional dedicated TLS listener for the kiosk network.

The admin paths are not mounted on this listener. Use the same database, response
signing key and template encryption key as the management service.
"""

from starlette.responses import Response

from .main import create_app

_device = create_app(devices_only=True)


async def app(scope, receive, send):
    if scope["type"] == "lifespan":
        await _device(scope, receive, send)
    elif (
        scope["type"] == "http"
        and scope["scheme"] == "https"
        and scope["method"] == "POST"
        and scope["path"].startswith("/v1/device/")
    ):
        await _device(scope, receive, send)
    elif scope["type"] == "websocket":
        await send({"type": "websocket.close", "code": 1008})
    else:
        await Response(status_code=404)(scope, receive, send)
