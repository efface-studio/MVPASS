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

import pytest
import uvicorn
from fastapi.testclient import TestClient

from facepass.center_members import today as kst_day
from facepass.main import create_app
from facepass.manage import create_operator, migrate
from tests.support import Trial, settings
from tests.test_applications import portal, resource
from tests.test_center_intervals import delegate
from tests.test_center_members import child, enable, join
from tests.test_center_spaces import space
from tests.test_center_stats import visit
from tests.test_forms import event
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
            create_operator(login, password, account_manager=True)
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
        with TestClient(create_app(cfg), base_url=origin) as client:
            center = Trial(client, cfg, authority)
            enable(center)
            delegate(center, [15, 30])
            other = center.admin("POST", "/sites", {"name": "창작 지점"}, 201)["id"]
            for site in (center.site, other):
                portal(center, site)
                center.admin("PUT", "/portals/" + site + "/listing", {"enabled": True})
            space(center, "댄스 연습실", hours=2, capacity=8)
            space(center, "음악실", site=other)
            resource(center, "item", 3, "무선 마이크")
            event(center)
            friend = join(center, "partner", "윤동행")
            child(center).signup()
            env.update(
                FP_TEST_CENTER=center.slug,
                FP_TEST_CENTER_ADMIN=center.password,
                FP_TEST_COMPANION=friend.number,
            )
        with (
            TestClient(create_app(cfg), base_url=origin) as client,
            pytest.MonkeyPatch.context() as clock,
        ):
            report = Trial(client, cfg, authority)
            _, guest, start, _, _ = visit(report, clock)
            env.update(
                FP_TEST_VISIT_ORG=report.slug,
                FP_TEST_VISIT_ADMIN=report.password,
                FP_TEST_VISIT_DAY=str(kst_day(start)),
                FP_TEST_VISIT_GUEST=guest.number,
            )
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
