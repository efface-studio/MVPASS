"""Bounded single-kiosk HTTPS load on a throwaway local database. No live endpoint option."""

import argparse
import ipaddress
import json
import math
import os
import socket
import ssl
import statistics
import tempfile
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import psycopg
import uvicorn
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

from facepass.db import bind
from facepass.main import create_app
from facepass.manage import migrate
from facepass.security import epoch, log_seal
from facepass.visits import visit_seal
from tests.support import SYNC, Trial, key, settings
from tests.test_local_attendance import PING, member, paired


def local_certificate(folder):
    now = datetime.now(UTC)
    private = key()
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "FacePass HTTPS load fixture")])
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(private.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=1))
        .not_valid_after(now + timedelta(hours=2))
        .add_extension(
            x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), False
        )
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .sign(private, hashes.SHA256())
    )
    pem = serialization.Encoding.PEM
    public, secret = folder / "cert.pem", folder / "secret.pem"
    public.write_bytes(cert.public_bytes(pem))
    secret.write_bytes(
        private.private_bytes(pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    )
    return public, secret


@contextmanager
def service(folder: Path):
    cfg, authority = settings(folder)
    migrate()
    public, secret = local_certificate(folder)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        addr = "https://127.0.0.1:" + str(sock.getsockname()[1])
        cfg = replace(cfg, origin=addr)
        server = uvicorn.Server(
            uvicorn.Config(
                create_app(cfg),
                ssl_certfile=public,
                ssl_keyfile=secret,
                access_log=False,
                log_level="error",
                workers=1,
            )
        )
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(500):
                if server.started:
                    break
                if not thread.is_alive():
                    raise RuntimeError("테스트 서버 구동 실패")
                time.sleep(0.03)
            if not server.started:
                raise TimeoutError("테스트 서버")
            params = dict(
                base_url=addr,
                verify=ssl.create_default_context(cafile=public),
                trust_env=False,
                timeout=10,
            )
            with httpx.Client(**params) as admin, httpx.Client(**params) as device:
                trial = Trial(admin, cfg, authority)
                trial.device.http = device
                trial.authorize()
                trial.enroll()
                yield trial
        finally:
            server.should_exit = True
            thread.join(12)
            if thread.is_alive():
                raise TimeoutError("테스트 서버 종료")


def sizes(db):
    result = db.execute("""SELECT relname, pg_total_relation_size(oid) AS bytes FROM pg_class
                WHERE relnamespace='fp'::regnamespace AND relname IN
                ('access_logs','device_sync_logs','request_nonces')""").fetchall()
    return {row["relname"]: row["bytes"] for row in result}


def run(t, count, workers):
    def transmit(op, body):
        path, headers, raw = t.device.request(op, body)
        reply = t.device.http.post(path, headers=headers, content=raw)
        receipt = t.device.unpack(reply, op, headers["x-nonce"])
        return receipt, len(raw), len(reply.content)

    def request(index):
        begin = time.perf_counter_ns()
        if index % 20 == 0:
            event = t.event(reason="unknown", user_id=None, score=None, live=None, span_ms=None)
            expected = "unknown"
        elif index % 20 == 1:
            event = t.event(live=0.1)
            expected = "evidence"
        else:
            event = t.event()
            expected = "matched"
        r, up, down = transmit("decide", event)
        duration = (time.perf_counter_ns() - begin) / 1e6
        if (
            r["id"] != event["id"]
            or r["reason"] != expected
            or (r["action"] == "allow") != (expected == "matched")
        ):
            raise RuntimeError("예상과 다른 판정")
        return duration, expected, up, down

    times = []
    results = Counter()
    upload = download = renewals = 0
    with psycopg.connect(t.cfg.database, autocommit=True, row_factory=dict_row) as db:
        pg_version = db.info.server_version
        before = sizes(db)
        sync = {**SYNC, "revision": t.lease["revision"], "model_version": t.profile["version"]}

        def renew():
            lease, up, down = transmit("sync", sync)
            if lease["action"] != "unchanged":
                raise RuntimeError("명단 버전 불일치")
            t.lease = lease
            return up + down

        heartbeat = renew()
        start = latest = time.perf_counter()
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for pos in range(0, count, 250):
                if time.perf_counter() - latest > 45:
                    renew()
                    renewals += 1
                    latest = time.perf_counter()
                for ms, reason, sent, received in pool.map(
                    request, range(pos, min(count, pos + 250))
                ):
                    results[reason] += 1
                    times.append(ms)
                    upload += sent
                    download += received
                if len(times) % 2000 == 0:
                    print("처리", len(times), flush=True)
        elapsed = time.perf_counter() - start
        after = sizes(db)
        checked = 0
        with db.transaction():
            bind(db, t.org)
            with db.cursor(name="validate_load") as cursor:
                for row in cursor.execute("SELECT * FROM fp.access_logs WHERE org_id=%s", (t.org,)):
                    if log_seal(t.cfg, row) != row["seal"]:
                        raise RuntimeError("무결성 검사 실패")
                    checked += 1
        if checked != len(times) or checked != count:
            raise RuntimeError("저장 건수 불일치")
    times.sort()

    def percentile(q):
        return round(times[math.ceil(q * len(times)) - 1], 3)

    return dict(
        at=datetime.now(UTC).isoformat(timespec="seconds"),
        transport="HTTPS loopback, HTTP/1.1",
        postgres=pg_version,
        device_count=1,
        gallery_count=1,
        server_workers=1,
        client_workers=workers,
        route="/v1/device/decide",
        requests=count,
        verified_rows=checked,
        decisions=results,
        errors=0,
        seconds=round(elapsed, 3),
        per_second=round(count / elapsed, 2),
        renewals=renewals,
        ms=dict(
            mean=round(statistics.mean(times), 3),
            p50=percentile(0.50),
            p95=percentile(0.95),
            p99=percentile(0.99),
            max=percentile(1),
        ),
        payload_bytes=dict(request=upload, response=download, unchanged_heartbeat=heartbeat),
        table_growth_bytes={k: after[k] - v for k, v in before.items()},
    )


def run_attendance(t, count, workers, *, online=False):
    """One signed terminal, 1000 subjects x 28 KST days, no images or templates."""
    d = paired(t)
    d.http = t.device.http
    n = min(count, 1000)
    today = epoch() - 10
    origin = today - ((count - 1) // n) * 86400
    people = []
    for i in range(n):
        who = {
            **member(),
            "name": f"합성-{i:04d}",
            "registered": origin - 1,
            "agreed": origin,
            "entries": [],
        }
        assert d.post("local-sync", {**PING, "member": who})["action"] == "stored"
        people.append(who)
    first = d.post("local-sync", PING)
    assert first["action"] == "connected"
    revision = first["revision"]

    def post(data):
        start = time.perf_counter_ns()
        path, headers, raw = d.request("local-sync", {**PING, **data})
        response = d.http.post(path, headers=headers, content=raw)
        receipt = d.unpack(response, "local-sync", headers["x-nonce"])
        return receipt, (time.perf_counter_ns() - start) / 1e6, len(raw), len(response.content)

    def request(i):
        who = people[i % n]
        if online:
            check, auth_ms, up1, down1 = post(
                {"check": [who["id"]], "propose": {"at": epoch(), "method": "face"}}
            )
            receipt, store_ms, up2, down2 = post({"confirm": check["confirmation"]})
            assert (
                receipt["results"] == ["attended"]
                and receipt["id"] == who["id"]
                and receipt["revision"] == revision
            )
            return auth_ms, 0, store_ms, up1 + up2, down1 + down2
        check, auth_ms, up1, down1 = post({"check": [who["id"]]})
        if len(check["members"]) != 1 or not check["members"][0]["active"]:
            raise RuntimeError("유효한 기기 사용자 조회 실패")
        heartbeat, ping_ms, up2, down2 = post({})
        assert heartbeat["action"] == "connected" and heartbeat["revision"] == revision
        recorded = origin + (i // n) * 86400
        receipt, store_ms, up3, down3 = post(
            {"member": {**who, "entries": [{"at": recorded, "method": "face"}]}}
        )
        if receipt["results"] != ["attended"] or receipt["id"] != who["id"]:
            raise RuntimeError("서명된 출석 저장 결과 불일치")
        return auth_ms, ping_ms, store_ms, up1 + up2 + up3, down1 + down2 + down3

    def bytes_used(db):
        rows = db.execute("""SELECT relname,pg_total_relation_size(oid) AS bytes FROM pg_class
             WHERE relnamespace='fp'::regnamespace AND relname IN ('visits','audit_logs','request_nonces','local_members')""").fetchall()
        return {row["relname"]: row["bytes"] for row in rows}

    auth, pings, save = [], [], []
    upload = download = 0
    with psycopg.connect(t.cfg.database, autocommit=True, row_factory=dict_row) as db:
        before = bytes_used(db)
        start = time.perf_counter()
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for pos in range(0, count, 250):
                for a, p, s, up, down in pool.map(request, range(pos, min(count, pos + 250))):
                    auth.append(a)
                    pings.append(p)
                    save.append(s)
                    upload += up
                    download += down
                if len(auth) % 2000 == 0:
                    print("처리", len(auth), flush=True)
        elapsed = time.perf_counter() - start
        after = bytes_used(db)
        checked = 0
        with db.transaction():
            bind(db, t.org)
            with db.cursor(name="verify_kiosk") as rows:
                for row in rows.execute(
                    "SELECT * FROM fp.visits WHERE org_id=%s AND device_id=%s", (t.org, d.id)
                ):
                    assert row["mode"] == ("online" if online else "offline")
                    if row["method"] != "local_face" or row["seal"] != visit_seal(t.cfg, row):
                        raise RuntimeError("출석 무결성 검증 실패")
                    checked += 1
            if checked != count:
                raise RuntimeError("서명된 출석 건수 불일치")
        pg = db.info.server_version
    # A retry comes after timing and must not insert a second visit.
    retry = d.post(
        "local-sync",
        {**PING, "member": {**people[0], "entries": [{"at": origin, "method": "face"}]}},
    )
    assert retry["results"] == ["already_attended"]

    def stats(samples):
        ordered = sorted(samples)
        return {
            **{
                f"p{pct}": round(ordered[math.ceil(pct * len(samples) / 100) - 1], 3)
                for pct in (50, 95, 99)
            },
            "mean": round(statistics.mean(ordered), 3),
            "max": round(max(ordered), 3),
        }

    return dict(
        at=datetime.now(UTC).isoformat(timespec="seconds"),
        transport="HTTPS loopback, HTTP/1.1",
        postgres=pg,
        device_count=1,
        users=n,
        days=math.ceil(count / n),
        server_workers=1,
        client_workers=workers,
        route="/v1/device/local-sync",
        attendances=count,
        mode="live" if online else "reported",
        requests=count * (2 if online else 3),
        verified_rows=checked,
        errors=0,
        seconds=round(elapsed, 3),
        visits_per_second=round(count / elapsed, 2),
        ms=dict(
            authorization=stats(auth),
            heartbeat=None if online else stats(pings),
            persistence=stats(save),
            total=stats([a + p + s for a, p, s in zip(auth, pings, save, strict=True)]),
        ),
        payload_bytes=dict(request=upload, response=download),
        duplicate=retry["results"][0],
        table_growth_bytes={k: after[k] - v for k, v in before.items()},
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--count", type=int, default=28000)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--out", type=Path)
    variants = parser.add_mutually_exclusive_group()
    variants.add_argument("--local-attendance", action="store_true")
    variants.add_argument("--online-attendance", action="store_true")
    args = parser.parse_args()
    for name in ("FP_ADMIN_URL", "FP_DATABASE_URL"):
        conn = conninfo_to_dict(os.environ[name])
        if not conn["dbname"].endswith("_load_test") or conn["host"] not in {
            "127.0.0.1",
            "localhost",
        }:
            parser.error("별도 로컬 _load_test DB만 허용")
    if not 1 <= args.count <= 28000 or not 1 <= args.workers <= 8:
        parser.error("요청 범위 초과")
    if args.online_attendance and args.count > 1000:
        parser.error("당일 출석은 1,000건 이하로 설정하세요")
    with tempfile.TemporaryDirectory() as temp, service(Path(temp)) as trial:
        if args.local_attendance or args.online_attendance:
            measured = run_attendance(
                trial, args.count, args.workers, online=args.online_attendance
            )
        else:
            measured = run(trial, args.count, args.workers)
        report = json.dumps(measured, ensure_ascii=False, indent=2)
    print(report)
    if args.out:
        args.out.write_text(report + "\n")
