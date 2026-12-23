"""Validate and atomically publish native artifacts. Run only on a trusted release machine.

Usage is in docs/install.md. Only the Mac release process writes to the private package store.
"""

import argparse
import hashlib
import hmac
import json
import mmap
import os
import plistlib
import re
import secrets
import shutil
import stat
import struct
import subprocess
import tempfile
import zipfile
from contextlib import contextmanager
from datetime import UTC
from pathlib import Path
from unicodedata import normalize
from uuid import UUID
from xml.etree import ElementTree

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from facepass.releases import DOMAIN, FILES, Package
from facepass.security import b64, canonical, decode, epoch

ROOT = Path(__file__).resolve().parents[2]
BUNDLE = "studio.efface.facepass"
APACHE_LICENSE = "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def run(*args):
    result = subprocess.run(
        args,
        capture_output=True,
        check=False,
        timeout=50 if str(args[0]).startswith("/usr/bin/") else None,
    )
    # Never print a signing tool's diagnostics, which may contain provisioning data.
    require(not result.returncode, f"{Path(args[0]).name} 검사에 실패했습니다.")
    return result.stdout


def fingerprint(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def outside(path):
    require(
        not path.resolve().is_relative_to(ROOT),
        "서명 자료와 배포 파일은 저장소 밖에 두세요.",
    )


def issue_android_key(folder):
    outside(folder)
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(folder.stat().st_mode & 0o077 == 0, "키 폴더 권한을 700으로 설정해 주세요.")
    store, safe = folder / "android.p12", folder / "android.pass"
    require(
        not store.exists() and not safe.exists(),
        "기존 서명 자료를 확인하세요. 덮어쓰지 않습니다.",
    )
    with safe.open("x") as out:
        out.write(secrets.token_urlsafe(48) + "\n")
    run(
        "keytool",
        "-genkeypair",
        "-alias",
        "mvpass",
        "-storetype",
        "PKCS12",
        "-keystore",
        store,
        "-storepass:file",
        safe,
        "-keyalg",
        "RSA",
        "-keysize",
        "3072",
        "-validity",
        "10950",
        "-dname",
        "CN=MVPASS, O=efface, C=KR",
        "-noprompt",
    )


def android(args, temp):
    folder = args.keys
    outside(folder)
    store, safe = folder / "android.p12", folder / "android.pass"
    require(
        all(
            p.is_file() and not p.is_symlink() and not p.stat().st_mode & 0o077
            for p in (store, safe)
        ),
        "Android 서명 키와 암호 파일의 위치·권한을 확인해 주세요.",
    )
    tools = args.tools
    source = args.file
    target = temp / "MVPASS.apk"
    run(tools / "zipalign", "-c", "-P", "16", "4", source)
    run(
        tools / "apksigner",
        "sign",
        "--ks",
        store,
        "--ks-type",
        "PKCS12",
        "--ks-key-alias",
        "mvpass",
        "--ks-pass",
        "file:" + str(safe),
        "--out",
        target,
        source,
    )
    result = run(
        tools / "apksigner", "verify", "--verbose", "--print-certs", target
    ).decode()
    certificate = run(
        "keytool",
        "-exportcert",
        "-alias",
        "mvpass",
        "-storetype",
        "PKCS12",
        "-keystore",
        store,
        "-storepass:file",
        safe,
    )
    digest = hashlib.sha256(certificate).hexdigest()
    require(
        re.findall(r"Signer #\d+ certificate SHA-256 digest: ([0-9a-f]+)", result)
        == [digest]
        and re.search(r"Verified using v[23] scheme .*: true", result),
        "APK 서명 정보를 확인하세요.",
    )
    run(tools / "zipalign", "-c", "-P", "16", "4", target)
    info = run(tools / "aapt", "dump", "badging", target).decode()
    metadata = re.search(
        r"package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", info
    )
    require(
        metadata
        and metadata[1] == BUNDLE
        and "application-debuggable" not in info
        and "sdkVersion:'29'" in info
        and "arm64-v8a" in info
        and "x86_64" in info,
        "MVPASS Android 릴리스 파일과 지원 기기를 확인해 주세요.",
    )
    return target, {
        "version": metadata[3],
        "build": int(metadata[2]),
        "certificate": digest,
    }


def windows(args, temp):
    project = ElementTree.parse(ROOT / "windows/Directory.Build.props")
    version = project.findtext("./PropertyGroup/Version")
    build = project.findtext("./PropertyGroup/MovePassPackageBuild")
    require(
        version and build and build.isdecimal() and int(build) > 0,
        "Windows 앱 버전과 배포 빌드 번호를 확인해 주세요.",
    )
    exe = args.file
    require(
        exe.name == "MVPASS.exe" and exe.stat().st_size > 1024**2,
        "MVPASS Windows 빌드를 확인해 주세요.",
    )
    with (
        exe.open("rb") as stream,
        mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as binary,
    ):
        pe = struct.unpack_from("<I", binary, 60)[0]
        require(
            binary[:2] == b"MZ"
            and binary[pe : pe + 6] == b"PE\0\0\x64\x86"
            and binary[pe + 24 : pe + 26] == b"\x0b\x02"
            and binary.find((version + ".0").encode("utf-16le")) >= 0
            and binary.find(b"MVPASS.dll") >= 0
            and binary.find(b"MovePass.Terminal.dll") >= 0,
            "프로젝트 버전과 일치하는 x64 독립 실행 파일이 필요합니다.",
        )
    require(
        fingerprint(args.license) == APACHE_LICENSE,
        "Apache 2.0 라이선스 원문을 확인해 주세요.",
    )
    dependencies = args.nuget
    core = dependencies / "microsoft.netcore.app.runtime.win-x64" / args.runtime
    desktop = (
        dependencies / "microsoft.windowsdesktop.app.runtime.win-x64" / args.runtime
    )
    zxing = json.loads(
        (ROOT / "windows/MovePass.Terminal/packages.lock.json").read_text()
    )["dependencies"]["net10.0"]["ZXing.Net"]["resolved"]
    target = temp / FILES["windows"][0]
    with zipfile.ZipFile(
        target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6
    ) as out:
        out.write(exe, "MVPASS.exe")
        out.write(core / "LICENSE.TXT", "licenses/dotnet.txt")
        out.write(core / "THIRD-PARTY-NOTICES.TXT", "licenses/dotnet-third-party.txt")
        out.write(desktop / "LICENSE", "licenses/windows-desktop.txt")
        out.write(args.license, "licenses/apache-2.0.txt")
        out.writestr(
            "licenses/zxing.txt",
            f"ZXing.Net {zxing} by Michael Jahn, based on ZXing.\r\n"
            "https://github.com/micjahn/ZXing.Net\r\nApache License 2.0 (apache-2.0.txt)\r\n",
        )
        text = (
            f"MVPASS {version} · Windows x64\r\n\r\n"
            "Windows 전용 키오스크 계정에서 압축을 풀고 MVPASS.exe를 실행하세요.\r\n"
            "게시자 서명(Authenticode)이 없습니다. 기관의 설치 정책에 따라 담당자에게 설치를 요청하세요.\r\n"
            "관리자 웹의 키오스크 메뉴에서 Windows 단말을 등록한 뒤 일회용 연결 정보를 붙여 넣으세요.\r\n"
            "회원 QR, 로그인 출석, 현장 접수를 지원하며 인터넷 연결이 필요합니다.\r\n"
        )
        out.writestr("MVPASS.txt", text.encode("utf-8-sig"))
    return target, {"version": version, "build": int(build)}


class InvalidIPA(ValueError):
    """No signing details, provisioning data or file names cross the web boundary."""

    def __init__(self, reason):
        self.reason = reason
        super().__init__(reason)


def check_ipa(ok, reason="format"):
    if not ok:
        raise InvalidIPA(reason)


def extract_ipa(source: Path, target: Path):
    # Never hand untrusted paths to an archive tool. Reject links, case-insensitive
    # twins and oversized archives before writing any data on the release machine.
    seen = set()
    # A normal IPA fits in a single ZIP. Bound the directory before zipfile allocates
    # an object for every entry. Multi-volume and Zip64 uploads are not needed here.
    with source.open("rb") as f:
        f.seek(max(0, source.stat().st_size - (65535 + 22)))
        tail = f.read()
    start = tail.rfind(b"PK\x05\x06")
    check_ipa(
        0 <= start <= len(tail) - 22 and b"PK\x06\x07" != tail[start - 20 : start - 16]
    )
    disk, root, local, count, length, _, comment = struct.unpack_from(
        "<HHHHIIH", tail, start + 4
    )
    check_ipa(
        disk == root == 0
        and local == count <= 12000
        and length <= 8 * 1024**2
        and len(tail) == start + 22 + comment
    )
    with zipfile.ZipFile(source) as archive:
        entries = archive.infolist()
        size = sum(item.file_size for item in entries)
        check_ipa(len(entries) == count and 0 < size < 1024**3)
        check_ipa(
            shutil.disk_usage(target.parent).free
            > size + source.stat().st_size + 128 * 1024**2,
            "storage",
        )
        for item in entries:
            name = item.filename.removesuffix("/")
            key = normalize("NFD", name).casefold()
            mode = item.external_attr >> 16
            check_ipa(
                item.orig_filename == item.filename
                and len(name) < 1024
                and not any(c in name for c in "\\:\x00\r\n")
                and all(part not in ("", ".", "..") for part in name.split("/"))
                and key not in seen
                and not item.flag_bits & 1
                and item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                and stat.S_IFMT(mode)
                in (0, stat.S_IFDIR if item.is_dir() else stat.S_IFREG)
            )
            seen.add(key)
            check_ipa(
                not key.endswith((".onnx", ".mobileconfig", ".p12", ".pfx", ".key"))
            )
            if item.is_dir():
                continue
            path = target / name
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with archive.open(item) as stream, path.open("xb") as file:
                shutil.copyfileobj(stream, file, 1024 * 1024)
                check_ipa(file.tell() == item.file_size)
            path.chmod(0o700 if mode & 0o111 else 0o600)
    apps = list((target / "Payload").glob("*.app"))
    check_ipa(len(apps) == 1 and apps[0].name == "FacePass.app" and apps[0].is_dir())
    return apps[0]


def apple_profile(path: Path, temp: Path):
    # Decoding a mobileprovision plist alone does not prove its origin.
    roots = temp / "roots.pem"
    roots.write_bytes(
        run(
            "/usr/bin/security",
            "find-certificate",
            "-a",
            "-c",
            "Apple Root CA",
            "-p",
            "/System/Library/Keychains/SystemRootCertificates.keychain",
        )
    )
    signer = temp / "profile.pem"
    raw = run(
        "/usr/bin/openssl",
        "smime",
        "-verify",
        "-inform",
        "DER",
        "-in",
        path,
        "-CAfile",
        roots,
        "-purpose",
        "any",
        "-signer",
        signer,
    )
    identities = x509.load_pem_x509_certificates(signer.read_bytes())
    check_ipa(len(identities) == 1, "signature")
    names = identities[0].subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    check_ipa(
        names and names[0].value == "Apple iPhone OS Provisioning Profile Signing",
        "signature",
    )
    return plistlib.loads(raw)


def inspect_ipa(source: Path, temp: Path, organization: UUID, team: str | None):
    app = extract_ipa(source, temp / "extracted")
    info = plistlib.loads((app / "Info.plist").read_bytes())
    check_ipa(
        info["CFBundleIdentifier"] == BUNDLE
        and info["CFBundleSupportedPlatforms"] == ["iPhoneOS"]
        and info["CFBundleExecutable"] == "FacePass"
        and info["CFBundlePackageType"] == "APPL"
        and re.fullmatch(r"[1-9][0-9]{0,9}", info["CFBundleVersion"])
    )
    run(
        "/usr/bin/codesign",
        "--verify",
        "--deep",
        "--strict",
        '-R=anchor apple generic and identifier "' + BUNDLE + '"',
        app,
    )
    profile = apple_profile(app / "embedded.mobileprovision", temp)
    devices = {d.upper() for d in profile.get("ProvisionedDevices", [])}
    permissions = profile["Entitlements"]
    entitlements = plistlib.loads(
        run("/usr/bin/codesign", "-d", "--entitlements", "-", "--xml", app)
    )
    app_id = entitlements.get("application-identifier", "")
    signed_team = entitlements.get("com.apple.developer.team-identifier")
    run("/usr/bin/codesign", "-d", f"--extract-certificates={temp / 'identity'}", app)
    certificate = (temp / "identity0").read_bytes()
    signer = x509.load_der_x509_certificate(certificate)
    names = signer.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    units = signer.subject.get_attributes_for_oid(NameOID.ORGANIZATIONAL_UNIT_NAME)
    check_ipa(
        devices
        and len(devices) <= 10000
        and all(
            re.fullmatch(r"[0-9A-F]{40}|[0-9A-F]{8}-[0-9A-F]{16}", d) for d in devices
        )
        and not profile.get("ProvisionsAllDevices")
        and not permissions.get("get-task-allow")
        and not entitlements.get("get-task-allow")
        and profile["TeamIdentifier"] == [signed_team]
        and signed_team == permissions.get("com.apple.developer.team-identifier")
        and (team is None or signed_team == team)
        and app_id in [p + "." + BUNDLE for p in profile["ApplicationIdentifierPrefix"]]
        and permissions.get("application-identifier") == app_id,
        "signature",
    )
    check_ipa(
        certificate in profile["DeveloperCertificates"]
        and names
        and names[0].value.startswith(("Apple Distribution:", "iPhone Distribution:"))
        and units
        and units[0].value == signed_team
        and int(signer.not_valid_before_utc.timestamp()) <= epoch(),
        "signature",
    )
    expiry = min(
        int(signer.not_valid_after_utc.timestamp()),
        int(profile["ExpirationDate"].replace(tzinfo=UTC).timestamp()),
    )
    check_ipa(expiry > epoch(), "expired")
    return {
        "version": info["CFBundleShortVersionString"],
        "build": int(info["CFBundleVersion"]),
        "certificate": hashlib.sha256(certificate).hexdigest(),
        "org_id": organization,
        "valid_until": expiry,
    }, devices


@contextmanager
def ios_owners(vault: Path, devices: set[str], org: UUID):
    """Serialize web and CLI registration. Reserve devices only for the reviewed organization."""
    import fcntl

    with (vault / "ios-registry.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        registry = vault / "ios-registry"
        registry.mkdir(exist_ok=True, mode=0o700)
        check_ipa(
            not registry.is_symlink() and not registry.stat().st_mode & 0o077, "storage"
        )
        key = vault / "ios-device-key"
        if not key.exists() and not any(registry.iterdir()):
            with key.open("xb") as stream:
                stream.write(secrets.token_bytes(32))
        device_key = key.read_bytes()
        check_ipa(len(device_key) == 32, "storage")
        owners = [
            registry / hmac.digest(device_key, d.encode(), "sha256").hex()
            for d in devices
        ]
        for owner in owners:
            if owner.exists():
                check_ipa(owner.read_text().strip() == org.hex, "scope")

        created = []

        def reserve():
            for owner in owners:
                if not owner.exists():
                    with owner.open("x") as file:
                        created.append(owner)
                        file.write(org.hex)

        try:
            yield reserve
        except (Exception, SystemExit):
            # Only undo reservations made by this attempted publication.
            for owner in created:
                owner.unlink(missing_ok=True)
            raise


def ios(args, temp):
    outside(args.devices)
    permitted = {
        s.strip().upper() for s in args.devices.read_text().splitlines() if s.strip()
    }
    copy = temp / "MVPASS.ipa"
    shutil.copyfile(args.file, copy)
    try:
        team = Path(os.environ["MVPASS_SECRETS_DIR"]) / "ios-team"
        fields, devices = inspect_ipa(
            copy,
            temp,
            args.organization,
            team.read_text().strip() if team.exists() else None,
        )
    except (InvalidIPA, KeyError, TypeError, ValueError, zipfile.BadZipFile, OSError):
        raise SystemExit(
            "MVPASS iOS Ad Hoc 배포 파일과 유효 기간을 확인하세요."
        ) from None
    require(devices <= permitted, "이 기관에 등록한 기기만 포함해 주세요.")
    args.verified_devices = devices
    return copy, fields


def publish(args, artifact, fields):
    # The signing operation is domain-separated from live terminal responses.
    vault = Path(os.environ["MVPASS_SECRETS_DIR"])
    outside(vault)
    key = serialization.load_der_private_key(
        decode((vault / "signer").read_text().strip()), None
    )
    require(
        isinstance(key, ec.EllipticCurvePrivateKey)
        and isinstance(key.curve, ec.SECP256R1),
        "서비스 서명 키를 확인하세요.",
    )
    meta = Package(
        platform=args.platform,
        size=artifact.stat().st_size,
        sha256=fingerprint(artifact),
        **fields,
    )
    blob = canonical(meta.model_dump(mode="json"))
    signature = key.sign(DOMAIN + blob, ec.ECDSA(hashes.SHA256()))
    root = vault / "apps"
    folder = root / meta.org_id.hex if meta.org_id else root
    require(
        not folder.is_symlink() and not root.is_symlink(), "저장 경로를 확인하세요."
    )
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    manifest = folder / (args.platform + ".json")
    dest = folder / (meta.sha256 + Path(FILES[args.platform][0]).suffix)
    with tempfile.TemporaryDirectory(dir=folder) as stage:
        staged = Path(stage) / dest.name
        shutil.copyfile(artifact, staged)
        require(fingerprint(staged) == meta.sha256, "패키지 복사 오류")
        staged.replace(dest)
        entry = Path(stage) / manifest.name
        entry.write_text(
            json.dumps({"payload": b64(blob), "signature": b64(signature)})
        )
        entry.replace(manifest)
    if not getattr(args, "quiet", False):
        print(meta.platform, meta.version, meta.size, meta.sha256)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True, dest="platform")
    init = commands.add_parser("init-android")
    init.add_argument("--keys", type=Path, required=True)
    for name in ("android", "ios", "windows"):
        entry = commands.add_parser(name)
        entry.add_argument("file", type=Path)
        if name == "android":
            entry.add_argument("--keys", type=Path, required=True)
            entry.add_argument("--tools", type=Path, required=True)
        elif name == "ios":
            entry.add_argument("--organization", type=UUID, required=True)
            entry.add_argument("--devices", type=Path, required=True)
        else:
            entry.add_argument("--license", type=Path, required=True)
            entry.add_argument("--nuget", type=Path, required=True)
            entry.add_argument("--runtime", type=str, required=True)
    args = parser.parse_args()
    if args.platform == "init-android":
        issue_android_key(args.keys)
        return
    with tempfile.TemporaryDirectory() as work:
        artifact, fields = {"android": android, "windows": windows, "ios": ios}[
            args.platform
        ](args, Path(work))
        if args.platform == "ios":
            vault = Path(os.environ["MVPASS_SECRETS_DIR"])
            outside(vault)
            try:
                with ios_owners(
                    vault, args.verified_devices, args.organization
                ) as reserve:
                    reserve()
                    publish(args, artifact, fields)
            except InvalidIPA:
                raise SystemExit("기관별 기기 할당 내역과 권한을 확인하세요.") from None
        else:
            publish(args, artifact, fields)


if __name__ == "__main__":
    main()
