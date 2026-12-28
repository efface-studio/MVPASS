import base64
import hmac
import json
import math
import os
import struct
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import HTTPException


def epoch() -> int:
    return int(time.time())


def canonical(data: Any) -> bytes:
    return json.dumps(data, separators=(",", ":"), sort_keys=True, allow_nan=False).encode()


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def decode(data: str) -> bytes:
    return base64.b64decode(data, validate=True)


def public_bytes(key: ec.EllipticCurvePublicKey) -> bytes:
    return key.public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )


def public_key(point: bytes) -> ec.EllipticCurvePublicKey:
    if len(point) != 65 or point[0] != 4:
        raise ValueError("P-256 public key required")
    return ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), point)


def generate_signer() -> str:
    key = ec.generate_private_key(ec.SECP256R1())
    return b64(
        key.private_bytes(
            serialization.Encoding.DER,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )


def verify(key: ec.EllipticCurvePublicKey, signature: str, data: bytes) -> None:
    try:
        key.verify(decode(signature), data, ec.ECDSA(hashes.SHA256()))
    except (ValueError, InvalidSignature) as e:
        raise HTTPException(401, "서명을 확인할 수 없습니다") from e


def validate_vector(value: str) -> bytes:
    raw = decode(value)
    if len(raw) != 512:
        raise ValueError("vector shape")
    length = math.fsum(x * x for x in struct.unpack("<128f", raw))
    if not math.isfinite(length) or abs(length - 1.0) > 1e-4:
        raise ValueError("vector norm")
    return raw


@dataclass(frozen=True, repr=False)
class Settings:
    database: str
    master: bytes
    signer: ec.EllipticCurvePrivateKey
    origin: str
    models: Path
    verifier: ec.EllipticCurvePublicKey | None = None
    device_origin: str | None = None
    device_ca: str | None = None
    platform_origin: str | None = None
    tenant_domain: str | None = None
    releases: Path | None = None
    previous_web_labels: frozenset[str] = frozenset()

    @classmethod
    def load(cls):
        master = decode(os.environ["FP_MASTER_KEY"])
        key = serialization.load_der_private_key(decode(os.environ["FP_SIGNER"]), None)
        if (
            len(master) != 32
            or not isinstance(key, ec.EllipticCurvePrivateKey)
            or not isinstance(key.curve, ec.SECP256R1)
        ):
            raise RuntimeError("서명 키 또는 암호화 키 설정을 확인하세요")
        authority = os.getenv("FP_TRUST_KEY")
        origin = os.environ["FP_ORIGIN"].rstrip("/")
        parts = urlsplit(origin)
        local = parts.scheme == "http" and parts.hostname in {"localhost", "127.0.0.1", "::1"}
        if (
            not (local or parts.scheme == "https")
            or not parts.hostname
            or parts.username
            or parts.query
            or parts.fragment
            or parts.path
        ):
            raise RuntimeError("FP_ORIGIN에는 HTTPS origin을 지정하세요")
        platform = os.getenv("FP_PLATFORM_ORIGIN", "").rstrip("/") or None
        if platform:
            admin = urlsplit(platform)
            if (
                admin.scheme != "https"
                or not admin.hostname
                or admin.username is not None
                or admin.query
                or admin.fragment
                or admin.path
                or admin.port == 0
                or admin.hostname == parts.hostname
            ):
                raise RuntimeError("FP_PLATFORM_ORIGIN에는 별도의 운영자 HTTPS 주소가 필요합니다.")
        domain = os.getenv("FP_TENANT_DOMAIN")
        if domain and (origin != f"https://{domain}" or platform != f"https://admin.{domain}"):
            raise RuntimeError("기관 및 운영자 도메인 설정을 확인하세요.")
        device_origin = os.getenv("FP_DEVICE_ORIGIN")
        ca_path = os.getenv("FP_DEVICE_CA")
        ca = None
        if device_origin:
            device_origin = device_origin.rstrip("/")
            endpoint = urlsplit(device_origin)
            if (
                endpoint.scheme != "https"
                or not endpoint.hostname
                or endpoint.username is not None
                or endpoint.query
                or endpoint.fragment
                or endpoint.path
                or endpoint.port == 0
            ):
                raise RuntimeError("FP_DEVICE_ORIGIN에 유효한 HTTPS origin이 필요합니다")
        if ca_path:
            if not device_origin:
                raise RuntimeError("사설 CA는 전용 HTTPS 단말 주소와 함께 사용하세요")
            cert = x509.load_pem_x509_certificate(Path(ca_path).read_bytes())
            if not cert.extensions.get_extension_for_class(x509.BasicConstraints).value.ca:
                raise RuntimeError("단말 배포용 루트 인증서가 필요합니다")
            ca = b64(cert.public_bytes(serialization.Encoding.DER))
        verifier = public_key(decode(authority)) if authority else None
        if verifier and public_bytes(verifier) == public_bytes(key.public_key()):
            raise RuntimeError("모델·무결성 승인 키는 서버 응답 서명 키와 분리하세요")
        return cls(
            os.environ["FP_DATABASE_URL"],
            master,
            key,
            origin,
            Path(os.getenv("FP_MODELS", "/models")),
            verifier,
            device_origin,
            ca,
            platform,
            domain,
            Path(folder) if (folder := os.getenv("FP_INSTALL_DIR")) else None,
            frozenset(os.getenv("FP_PREVIOUS_WEB_LABELS", "").split()),
        )

    def derive(self, name: str) -> bytes:
        return HKDF(
            algorithm=hashes.SHA256(), length=32, salt=None, info=("fp1/" + name).encode()
        ).derive(self.master)

    def mac(self, purpose: str, data: bytes) -> bytes:
        return hmac.digest(self.derive(purpose), data, "sha256")

    def box(self, org, site) -> AESGCM:
        return AESGCM(self.derive(f"template/v1/{org}/{site}"))

    def sign(self, obj: dict) -> dict[str, str]:
        raw = canonical(obj)
        return {
            "payload": b64(raw),
            "signature": b64(self.signer.sign(raw, ec.ECDSA(hashes.SHA256()))),
        }


def template_aad(org, site, person, version: str) -> bytes:
    return canonical(["fp1", str(org), str(site), str(person), version, "v1"])


def log_seal(settings: Settings, record: dict) -> bytes:
    protected = (
        "org_id",
        "site_id",
        "device_id",
        "id",
        "user_id",
        "occurred_at",
        "mode",
        "result",
        "reason",
        "version",
        "revision",
        "lease_id",
    )
    return settings.mac(
        "event", canonical([str(record[k]) for k in protected]) + record["event_hash"]
    )
