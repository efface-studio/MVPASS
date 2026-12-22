"""Create a private trust anchor and LAN-only TLS certificate outside the repository."""

import argparse
import ipaddress
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID


def common_name(value: str):
    return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, value)])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("ip", type=ipaddress.IPv4Address)
    args = parser.parse_args()
    if not any(
        args.ip in ipaddress.ip_network(cidr)
        for cidr in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
    ):
        parser.error("이 설정에는 사설 LAN의 IPv4 주소가 필요합니다.")
    os.umask(0o077)
    folder = args.directory.resolve()
    if Path(__file__).resolve().parents[1] in [folder, *folder.parents]:
        parser.error("인증서 디렉터리는 저장소 바깥에 두세요.")
    generate(folder, args.ip)


def generate(folder: Path, ip: ipaddress.IPv4Address):
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    now = datetime.now(UTC)
    root, leaf = (ec.generate_private_key(ec.SECP256R1()) for _ in range(2))
    issuer = common_name("FacePass device network")
    for ca, key, label in [(True, root, "ca"), (False, leaf, "server")]:
        builder = (
            x509.CertificateBuilder()
            .issuer_name(issuer)
            .subject_name(issuer if ca else common_name("FacePass local service"))
            .public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=5))
            .not_valid_after(now + timedelta(days=365 if ca else 90))
            .add_extension(x509.BasicConstraints(ca, 0 if ca else None), critical=True)
            .add_extension(
                x509.KeyUsage(not ca, False, False, False, False, ca, ca, False, False),
                critical=True,
            )
            .add_extension(
                x509.SubjectKeyIdentifier.from_public_key(key.public_key()),
                critical=False,
            )
            .add_extension(
                x509.AuthorityKeyIdentifier.from_issuer_public_key(root.public_key()),
                critical=False,
            )
        )
        if not ca:
            builder = builder.add_extension(
                x509.SubjectAlternativeName([x509.IPAddress(ip)]), critical=False
            )
            builder = builder.add_extension(
                x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False
            )
        cert = builder.sign(root, hashes.SHA256())
        (folder / (label + ".pem")).write_bytes(
            cert.public_bytes(serialization.Encoding.PEM)
        )
    # Do not save the CA private key and never modify the system trust store.
    (folder / "server.key").write_bytes(
        leaf.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )


if __name__ == "__main__":
    main()
