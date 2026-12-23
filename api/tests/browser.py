"""Run a browser suite with a random test organization on loopback only."""

import os
import secrets
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import replace
from pathlib import Path

import uvicorn
from fastapi.testclient import TestClient

from facepass.main import create_app
from facepass.manage import create_operator, migrate
from tests.support import Trial, settings
from tests.test_install import package
from tests.test_local_attendance import PING, member, paired, service_member


def check():
    root = Path(__file__).resolve().parents[2]
    web = Path(os.environ.get("FP_TEST_WEB", root / "web")).resolve()
    env = {k: v for k, v in os.environ.items() if not k.startswith("FP_")}
    env.update(NEXT_TELEMETRY_DISABLED="1", FP_API_ORIGIN="http://127.0.0.1:8312", FP_DEMO="0")
    origin = "http://127.0.0.1:3412"
    with tempfile.TemporaryDirectory() as temp:
        cfg, authority = settings(Path(temp))
        cfg = replace(cfg, origin=origin, verifier=None, releases=Path(temp) / "fixtures")
        package(cfg)
        package(cfg, "windows", b"synthetic Windows fixture")
        migrate()
        if os.getenv("FP_CONTROL_URL"):
            login = "browser-" + secrets.token_hex(12)
            password = secrets.token_urlsafe(30)
            create_operator(login, password)
            env.update(FP_TEST_CONTROL_LOGIN=login, FP_TEST_CONTROL_PASSWORD=password)
        with TestClient(create_app(cfg), base_url=origin) as client:
            t = Trial(client, cfg, authority)
            d = paired(t)
            service_member(t, name="연결 대상", affiliation="웹 시험")
            profile = member()
            today = profile["entries"].pop()
            receipt = d.post("local-sync", {**PING, "member": profile})
            assert receipt["results"] == ["attended"]
            proposal = d.post("local-sync", {**PING, "check": [profile["id"]], "propose": today})
            live = d.post("local-sync", {**PING, "confirm": proposal["confirmation"]})
            assert live["results"] == ["attended"]
            d.post("local-sync", {**PING, "memory_mb": 672})
            d.post("help", {"language": "ja"})
            env.update(FP_TEST_ORGANIZATION=t.slug, FP_TEST_PASSWORD=t.password)
        server = uvicorn.Server(
            uvicorn.Config(
                create_app(cfg),
                host="127.0.0.1",
                port=8312,
                log_level="warning",
                access_log=False,
                proxy_headers=False,
            )
        )
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        try:
            for _ in range(150):
                if server.started:
                    break
                time.sleep(0.02)
            if not server.started:
                raise RuntimeError("테스트 전용 API를 열 수 없습니다")
            subprocess.run(
                ["npm", "test", "--", *sys.argv[1:]], cwd=web, env=env, check=True, timeout=340
            )
        finally:
            server.should_exit = True
            thread.join(timeout=8)


if __name__ == "__main__":
    check()
