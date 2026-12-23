"""Run the actual Swift transport against a disposable HTTPS listener on macOS."""

import ipaddress
import json
import selectors
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path
from uuid import UUID

import pytest
import uvicorn
from cryptography import x509
from cryptography.hazmat.primitives.serialization import Encoding

from facepass.main import create_app
from facepass.manage import local_attendance
from facepass.security import b64
from tests.test_local_attendance import service_member

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.skipif(sys.platform != "darwin", reason="Apple Security and CryptoKit required")
def test_swift_device_tls(trial, tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT))
    from ops.lan_tls import generate

    t = trial
    binary = tmp_path / "swift-http"
    subprocess.run(
        [
            "swiftc",
            "ipad/FacePass/DeviceAPI.swift",
            "ipad/Sources/FacePassCore/Engine.swift",
            "ipad/Sources/FacePassCore/ResponseBuffer.swift",
            "ipad/Lab/TrialRoster.swift",
            "ipad/Lab/LocalSync.swift",
            "ipad/Lab/LocalLink.swift",
            "ipad/IntegrationTests/main.swift",
            "-o",
            str(binary),
        ],
        check=True,
        cwd=ROOT,
        timeout=100,
    )
    tls = tmp_path / "tls"
    generate(tls, ipaddress.IPv4Address("127.0.0.1"))
    connection = t.admin(
        "POST",
        "/devices",
        {"name": "통신 시험", "site_id": t.site, "platform": "ios", "purpose": "attendance"},
        201,
    )
    local_attendance(t.slug, UUID(connection["device_id"]))
    ca = x509.load_pem_x509_certificate((tls / "ca.pem").read_bytes())
    with socket.socket() as tcp:
        tcp.bind(("127.0.0.1", 0))
        connection["url"] = "https://127.0.0.1:" + str(tcp.getsockname()[1])
        connection["tls_ca"] = b64(ca.public_bytes(Encoding.DER))
        (tmp_path / "FacePass-setup.json").write_text(json.dumps(connection))
        server = uvicorn.Server(
            uvicorn.Config(
                create_app(t.cfg),
                log_level="warning",
                access_log=False,
                proxy_headers=False,
                ssl_keyfile=str(tls / "server.key"),
                ssl_certfile=str(tls / "server.pem"),
            )
        )
        thread = threading.Thread(target=server.run, kwargs={"sockets": [tcp]}, daemon=True)
        thread.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(0.02)
            assert server.started
            with (
                subprocess.Popen(
                    [str(binary), str(tmp_path)],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    text=True,
                ) as client,
                selectors.DefaultSelector() as selector,
            ):
                selector.register(client.stdout, selectors.EVENT_READ)

                def expect(value):
                    assert selector.select(24), "Swift transport timeout"
                    result = client.stdout.readline().strip()
                    assert result == value, result

                try:
                    expect("published")
                    visits = t.admin("GET", "/visits?device_id=" + connection["device_id"])
                    assert [v["method"] for v in visits["items"]] == [
                        "local_face",
                        "local_operator",
                    ]
                    row = t.admin("GET", "/people?q=통신 시험")["items"][0]
                    path = "/people/" + row["id"]
                    t.admin(
                        "PUT",
                        path,
                        {
                            "name": "수정 후",
                            "affiliation": "새 소속",
                            "employee_no": row["employee_no"],
                        },
                    )
                    client.stdin.write("changed\n")
                    client.stdin.flush()
                    expect("updated")
                    t.admin("DELETE", path, status=204)
                    client.stdin.write("retired\n")
                    client.stdin.flush()
                    expect("ready")
                    t.admin(
                        "PUT", "/sites/" + t.site, {"name": "오프라인 검증", "offline_seconds": 600}
                    )
                    existing, permission = service_member(t)
                    ticket = t.admin(
                        "POST",
                        f"/people/{existing}/sites/{t.site}/local-ticket",
                        {"device_id": connection["device_id"]},
                    )
                    client.stdin.write(ticket["ticket"] + "\n")
                    client.stdin.flush()
                    expect("online")
                    t.admin(
                        "PUT",
                        f"/people/{existing}/sites/{t.site}",
                        {**permission, "enabled": False},
                        204,
                    )
                    client.stdin.write("revoked\n")
                    client.stdin.flush()
                    expect("denied")
                    server.should_exit = True
                    thread.join(5)
                    assert not thread.is_alive()
                    client.stdin.write("offline\n")
                    client.stdin.flush()
                    expect("complete")
                    confirmed = t.admin("GET", "/visits?user_id=" + existing)
                    assert confirmed["total"] == 1
                    assert confirmed["items"][0]["mode"] == "online"
                    assert confirmed["items"][0]["method"] == "local_face"
                    assert t.admin("GET", "/people?q=연동 검증")["total"] == 1
                    assert client.wait(timeout=4) == 0
                    assert t.admin("GET", "/people?q=수정 후")["total"] == 0
                finally:
                    if client.poll() is None:
                        client.terminate()
        finally:
            server.should_exit = True
            thread.join(5)
        assert not thread.is_alive()
