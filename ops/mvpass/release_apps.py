"""Validate and atomically publish native artifacts. Run only on a trusted release machine.

Usage is in docs/install.md. Nothing in the running API accepts packages, keys or build paths.
"""

import argparse
import hashlib
import json
import mmap
import os
import plistlib
import re
import secrets
import shutil
import struct
import subprocess
import tempfile
import zipfile
from datetime import UTC
from pathlib import Path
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
    result = subprocess.run(args, capture_output=True, check=False)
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


def ios(args, temp):
    outside(args.devices)
    permitted = {
        s.strip().upper() for s in args.devices.read_text().splitlines() if s.strip()
    }
    require(permitted, "기관에 등록된 기기 목록이 필요합니다.")
    with zipfile.ZipFile(args.file) as archive:
        for item in archive.infolist():
            path = Path(item.filename)
            require(
                not path.is_absolute()
                and ".." not in path.parts
                and (item.external_attr >> 16) & 0o170000 != 0o120000,
                "배포 파일의 경로를 확인해 주세요.",
            )
        require(
            sum(i.file_size for i in archive.infolist()) < 1024**3,
            "배포 파일 크기를 확인하세요.",
        )
    copy = temp / "MVPASS.ipa"
    shutil.copyfile(args.file, copy)
    run("ditto", "-x", "-k", copy, temp / "extracted")
    apps = list((temp / "extracted/Payload").glob("*.app"))
    require(len(apps) == 1, "단일 앱의 Ad Hoc 내보내기가 필요합니다.")
    app = apps[0]
    run("codesign", "--verify", "--deep", "--strict", app)
    info = plistlib.loads((app / "Info.plist").read_bytes())
    require(
        info["CFBundleIdentifier"] == BUNDLE
        and info["CFBundleSupportedPlatforms"] == ["iPhoneOS"],
        "MVPASS iOS 실기기용 파일을 확인하세요.",
    )
    profile = plistlib.loads(
        run("security", "cms", "-D", "-i", app / "embedded.mobileprovision")
    )
    devices = {d.upper() for d in profile.get("ProvisionedDevices", [])}
    permissions = profile["Entitlements"]
    entitlements = plistlib.loads(run("codesign", "-d", "--entitlements", "-", app))
    app_id = entitlements.get("application-identifier", "")
    require(
        devices
        and devices <= permitted
        and not profile.get("ProvisionsAllDevices")
        and not permissions.get("get-task-allow")
        and not entitlements.get("get-task-allow")
        and entitlements.get("com.apple.developer.team-identifier")
        in profile["TeamIdentifier"]
        and app_id in [p + "." + BUNDLE for p in profile["ApplicationIdentifierPrefix"]]
        and permissions.get("application-identifier") == app_id,
        "이 기관의 기기만 포함하는 Ad Hoc 프로필을 사용하세요.",
    )
    prefix = temp / "identity"
    run("codesign", "-d", "--extract-certificates", prefix, app)
    certificate = (temp / "identity0").read_bytes()
    signer = x509.load_der_x509_certificate(certificate)
    names = signer.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    require(
        certificate in profile["DeveloperCertificates"]
        and names
        and names[0].value.startswith(("Apple Distribution:", "iPhone Distribution:")),
        "Apple 배포 인증서가 필요합니다.",
    )
    expiry = min(
        int(signer.not_valid_after_utc.timestamp()),
        int(profile["ExpirationDate"].replace(tzinfo=UTC).timestamp()),
    )
    require(expiry > epoch(), "iOS 프로필이 만료됐습니다.")
    return copy, {
        "version": info["CFBundleShortVersionString"],
        "build": int(info["CFBundleVersion"]),
        "certificate": hashlib.sha256(certificate).hexdigest(),
        "org_id": args.organization,
        "valid_until": expiry,
    }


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
        publish(args, artifact, fields)


if __name__ == "__main__":
    main()
