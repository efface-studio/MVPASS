"""Synthetic authorization fixtures. No image data, trained weights or operational keys."""

import hashlib
import json
import math
import os
import secrets
import struct
from pathlib import Path
from uuid import uuid4

import httpx
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from psycopg.conninfo import conninfo_to_dict

from facepass.manage import create_admin
from facepass.security import Settings, b64, canonical, decode, epoch, public_bytes

ORIGIN = "https://testserver"
ADMIN = "/v1/admin"
SYNC = {"app_version": "0.1.0", "health": "ok", "memory_mb": 800, "revision": 0}


def uid():
    return str(uuid4())


def key():
    return ec.generate_private_key(ec.SECP256R1())


def settings(temp: Path):
    names = ["FP_DATABASE_URL", "FP_ADMIN_URL"]
    if os.getenv("FP_CONTROL_URL"):
        names.append("FP_CONTROL_URL")
    for name in names:
        info = conninfo_to_dict(os.environ[name])
        if not info["dbname"].endswith("_test") or info["host"] not in {
            "localhost",
            "127.0.0.1",
            "postgres",
        }:
            raise RuntimeError("테스트 전용 PostgreSQL이 필요합니다")
    authority = key()
    return Settings(
        os.environ["FP_DATABASE_URL"], os.urandom(32), key(), ORIGIN, temp, authority.public_key()
    ), authority


def vector(i):
    return b64(struct.pack("<128f", math.cos(i * 0.1), math.sin(i * 0.1), *([0.0] * 126)))


def signed(authority, org, kind, **fields):
    data = {
        "org_id": org,
        "kind": kind,
        "issued_at": epoch(),
        "expires_at": epoch() + 7200,
        "evidence_hash": hashlib.sha256(b"test-only").hexdigest(),
        **fields,
    }
    raw = canonical(data)
    return {"payload": b64(raw), "signature": b64(authority.sign(raw, ec.ECDSA(hashes.SHA256())))}


class Terminal:
    def __init__(self, client: httpx.Client, cfg: Settings, org, device, platform="android"):
        self.http = client
        self.cfg = cfg
        self.org = org
        self.id = device
        self.key = key()
        self.platform = platform
        self.point = public_bytes(self.key.public_key())

    def request(self, op, body, *, when=None, nonce=None):
        path = f"/v1/device/{op}"
        stamp = str(when if when is not None else epoch())
        raw = canonical(body)
        token = nonce or uid()
        msg = "\n".join(
            ["FP1", "POST", path, self.org, self.id, stamp, token, hashlib.sha256(raw).hexdigest()]
        )
        headers = {
            "content-type": "application/json",
            "x-org": self.org,
            "x-device": self.id,
            "x-time": stamp,
            "x-nonce": token,
            "x-signature": b64(self.key.sign(msg.encode(), ec.ECDSA(hashes.SHA256()))),
        }
        return path, headers, raw

    def unpack(self, r, op, nonce):
        assert r.status_code == 200, (op, r.status_code, r.json().get("detail"))
        data = r.json()
        raw = decode(data["payload"])
        self.cfg.signer.public_key().verify(
            decode(data["signature"]), raw, ec.ECDSA(hashes.SHA256())
        )
        receipt = json.loads(raw)
        assert receipt["device_id"] == self.id and receipt["org_id"] == self.org
        assert receipt["nonce"] == nonce and receipt["operation"] == op
        return receipt

    def post(self, op, body, status=200, **kwargs):
        path, headers, raw = self.request(op, body, **kwargs)
        res = self.http.post(path, headers=headers, content=raw)
        if status != 200:
            assert res.status_code == status, (op, res.status_code)
            return None
        return self.unpack(res, op, headers["x-nonce"])


class Trial:
    def __init__(self, client, cfg, authority, *, platform="android", purpose="access"):
        self.http = client
        self.http.headers["origin"] = cfg.origin
        self.cfg = cfg
        self.authority = authority
        self.slug = "qa-" + secrets.token_hex(8)
        self.password = secrets.token_urlsafe(22)
        self.org = str(create_admin(self.slug, "owner", self.password, name="검증 사업부"))
        self.login()
        self.site = self.admin("POST", "/sites", {"name": "본사"}, 201)["id"]
        self.device, self.config = self.pair(self.site, platform, purpose)
        self.profile = json.loads(
            (Path(__file__).resolve().parents[2] / "common" / "synthetic.json").read_text()
        )["model"]
        for kind in ("embedding", "pad"):
            # A header fixture only. This file is never supplied to a LiteRT runtime.
            fixture = b"\x08\x00\x00\x00TFL3" + os.urandom(16)
            digest = hashlib.sha256(fixture).hexdigest()
            (cfg.models / (digest + ".tflite")).write_bytes(fixture)
            self.profile[kind + "_hash"] = digest
        self.permission = {
            "enabled": True,
            "service_only": purpose != "access",
            "starts": epoch() - 60,
            "ends": epoch() + 86400,
        }
        self.person = self.create_person("TEST01")
        self.lease = None

    def login(self, login="owner", password=None):
        response = self.http.post(
            ADMIN + "/login",
            json={"organization": self.slug, "login": login, "password": password or self.password},
        )
        assert response.status_code == 200
        self.http.headers["x-csrf"] = response.json()["csrf"]

    def admin(self, method, path, data=None, status=200):
        r = self.http.request(method, ADMIN + path, json=data)
        assert r.status_code == status, (
            method,
            path,
            r.status_code,
            r.json().get("detail") if r.content else "",
        )
        return r.json() if r.content else None

    def pair(self, site, platform, purpose="access"):
        response = self.admin(
            "POST",
            "/devices",
            {"name": "입구", "site_id": site, "platform": platform, "purpose": purpose},
            201,
        )
        device = Terminal(self.http, self.cfg, self.org, response["device_id"], platform)
        body = {"code": response["code"], "public_key": b64(device.point), "platform": platform}
        assert device.post("pair", body)["action"] == "paired"
        return device, body

    def create_person(self, number):
        return self.admin(
            "POST",
            "/people",
            {
                "employee_no": number,
                "name": "시험 직원",
                "site_id": self.site,
                "permission": self.permission,
            },
            201,
        )["id"]

    def release(self):
        return signed(
            self.authority, self.org, "model", license_ref="TEST ONLY", profile=self.profile
        )

    def integrity(self, device=None):
        d = device or self.device
        return signed(
            self.authority,
            self.org,
            "integrity",
            device_id=d.id,
            public_key_hash=hashlib.sha256(d.point).hexdigest(),
            platform=d.platform,
            app_version="0.1.0",
            version=self.profile["version"],
            verified_boot=True,
            hardware_key=True,
            camera_verified=True,
        )

    def authorize(self):
        self.admin("POST", "/models", self.release(), 201)
        self.admin(
            "PUT",
            "/sites/" + self.site,
            {"name": "본사", "offline_seconds": 3600, "model_version": self.profile["version"]},
        )
        assert self.device.post("sync", SYNC)["action"] == "pending"
        self.proof = self.integrity()
        self.admin("POST", "/devices/" + self.device.id + "/integrity", self.proof)
        self.lease = self.device.post("sync", SYNC)
        assert self.lease["action"] == "ready"

    def enrollment(self, person=None):
        code = self.admin(
            "POST",
            f"/people/{person or self.person}/sites/{self.site}/ticket",
            {"device_id": self.device.id, "basis": "consent", "basis_ref": "test-record"},
        )
        return {
            "ticket": code["ticket"],
            "version": self.profile["version"],
            "revision": self.lease["revision"],
            "shots": [
                {"vector": vector(i), "live": 0.99, "yaw": yaw, "span_ms": 230}
                for i, yaw in enumerate([0, -20, 20])
            ],
        }

    def enroll(self, person=None):
        body = self.enrollment(person)
        assert self.device.post("enroll", body)["action"] == "enrolled"
        self.lease = self.device.post("sync", SYNC)
        return body

    def event(self, **fields):
        base = {
            "id": uid(),
            "at": epoch(),
            "mode": "online",
            "reason": "candidate",
            "user_id": self.person,
            "version": self.profile["version"],
            "revision": self.lease["revision"],
            "lease_id": self.lease["nonce"],
            "score": 0.98,
            "live": 0.99,
            "span_ms": 250,
        }
        return {**base, **fields}
