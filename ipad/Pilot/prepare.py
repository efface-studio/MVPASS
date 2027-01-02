"""Generate the shared kiosk with the permission-gated camera pilot."""

import hashlib
import json
import plistlib
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROJECT = ROOT / "FacePass.xcodeproj"
OUT = ROOT / "FacePassPilot.xcodeproj"
ASSETS = "../.local/lab"
MODEL = "face_recognition_sface_2021dec_int8.onnx"
MOTION_ASSETS = "../.local/motion"
MOTION_SOURCE = (
    "https://huggingface.co/garciafido/minifasnet-v2-anti-spoofing-onnx/resolve/"
    "d29c87568ca9b5662da803b10f217c4db20b142b/"
)
MOTION_FILES = {
    "anti-spoof-mn3.onnx": (
        "https://storage.openvinotoolkit.org/repositories/open_model_zoo/public/"
        "2022.1/anti-spoof-mn3/anti-spoof-mn3.onnx",
        "c4c99af04603b62d7e44f6f4daeb33e0daeccc696008c0b1d62f6f5cebbb3262",
    ),
    "anti-spoof-mn3-LICENSE.txt": (
        "https://raw.githubusercontent.com/kirillProkofiev/training_extensions/kp/antispoofing/LICENSE",
        "4d10fe5f3aa176b05b229a248866bad70b834c173f1252a814ff4748d8a13837",
    ),
    "minifasnet_v2.onnx": (
        "minifasnet_v2.onnx",
        "d7b3cd9ba8a7ceb13baa8c4720902e27ca3112eff52f926c08804af6b6eecc7b",
    ),
    "MiniFASNet-LICENSE.txt": (
        "LICENSE",
        "daf94bf1dc9cc5700fe5af2c7c0cbd1836e70d509ed78fd0bebef7432edee6fb",
    ),
}


def prepare_motion():
    folder = ROOT / MOTION_ASSETS
    folder.mkdir(parents=True, exist_ok=True)
    for name, (source, digest) in MOTION_FILES.items():
        destination = folder / name
        if destination.exists():
            if hashlib.sha256(destination.read_bytes()).hexdigest() != digest:
                raise ValueError(f"{name} 검증 실패. 캐시를 확인하세요.")
            continue
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            path = Path(tmp) / name
            subprocess.run(
                [
                    "curl", "-q", "-fsSL", "--proto", "=https", "--retry", "2",
                    "--max-time", "90", "--max-filesize", "16000000" if name == "anti-spoof-mn3.onnx" else "2500000",
                    "-o", str(path), source if source.startswith("https://") else MOTION_SOURCE + source,
                ],
                check=True,
            )
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise ValueError(f"{name} 다운로드 검증 실패")
            path.replace(destination)


def project(path):
    return json.loads(
        subprocess.check_output(
            ["plutil", "-convert", "json", "-o", "-", path / "project.pbxproj"]
        )
    )


def make():
    if hashlib.sha256((ROOT / ASSETS / MODEL).read_bytes()).hexdigest() != (
        "2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a"
    ):
        raise ValueError("먼저 ipad/Lab/prepare.py로 시험용 파일을 준비하세요.")
    app = project(PROJECT)
    nodes = app["objects"]
    lab = project(ROOT / "FacePassLab.xcodeproj")["objects"]
    settings = next(
        node["buildSettings"]
        for node in lab.values()
        if node.get("buildSettings", {}).get("SWIFT_OBJC_BRIDGING_HEADER")
        == "Lab/SFace.h"
    )

    def add(path, kind, stage="PBXSourcesBuildPhase"):
        if not (ROOT / path).is_file():
            raise FileNotFoundError(path)
        ref, obj = [
            hashlib.sha256((path + suffix).encode()).hexdigest()[:24].upper()
            for suffix in ("ref", "build")
        ]
        if ref in nodes or obj in nodes:
            raise ValueError(path)
        nodes[ref] = {
            "isa": "PBXFileReference",
            "path": path,
            "sourceTree": "SOURCE_ROOT",
            "lastKnownFileType": kind,
        }
        nodes[obj] = {"isa": "PBXBuildFile", "fileRef": ref}
        (phase,) = (node for node in nodes.values() if node["isa"] == stage)
        phase["files"].append(obj)

    for name in ("TrialAttendance", "TrialFlow", "Embedder"):
        add("Lab/" + name + ".swift", "sourcecode.swift")
    for source in sorted((ROOT / "Pilot").glob("*.swift")):
        add("Pilot/" + source.name, "sourcecode.swift")
    add("Lab/SFace.cpp", "sourcecode.cpp.cpp")
    add("Pilot/Presentation.cpp", "sourcecode.cpp.cpp")
    prepare_motion()
    for name in MOTION_FILES:
        add(MOTION_ASSETS + "/" + name, "file", "PBXResourcesBuildPhase")
    add("Pilot/MiniFASNet-Notice.txt", "text", "PBXResourcesBuildPhase")
    add("PrivacyInfo.xcprivacy", "text.xml", "PBXResourcesBuildPhase")
    for sound in sorted((ROOT / "Pilot/Sounds").glob("*.wav")):
        add("Pilot/Sounds/" + sound.name, "audio.wav", "PBXResourcesBuildPhase")
    for name in (
        MODEL,
        "ORT-LICENSE.txt",
        "SFace-LICENSE.txt",
        "ThirdPartyNotices.txt",
    ):
        add(ASSETS + "/" + name, "file", "PBXResourcesBuildPhase")
    for node in nodes.values():
        if node.get("path") == "FacePass.app":
            node["path"] = "FacePassPilot.app"
        target = node.get("buildSettings", {})
        if target.get("PRODUCT_BUNDLE_IDENTIFIER") != "kr.mvpass.kiosk":
            continue
        for key, value in settings.items():
            if key.startswith(
                ("FRAMEWORK_SEARCH_PATHS", "SYSTEM_HEADER_SEARCH_PATHS")
            ) or key in (
                "CLANG_CXX_LANGUAGE_STANDARD",
                "SWIFT_OBJC_BRIDGING_HEADER",
                "OTHER_LDFLAGS",
            ):
                target[key] = value
        target.update(
            SWIFT_OBJC_BRIDGING_HEADER="Pilot/FaceModels.h",
            SWIFT_ACTIVE_COMPILATION_CONDITIONS="$(inherited) MVPASS_FACE_TRIAL",
            MARKETING_VERSION="0.5.8",
            CURRENT_PROJECT_VERSION="44",
            CODE_SIGN_IDENTITY="Apple Development",
            SKIP_INSTALL="NO",
            PRODUCT_NAME="FacePassPilot",
            INFOPLIST_KEY_MVPASSFaceTrial="1",
            INFOPLIST_KEY_NSCameraUsageDescription="회원이 선택한 얼굴 등록과 출석, QR 확인에 전면 카메라를 사용합니다.",
        )
    OUT.mkdir(exist_ok=True)
    (OUT / "project.pbxproj").write_bytes(plistlib.dumps(app))
    scheme = Path("xcshareddata/xcschemes/FacePass.xcscheme")
    (OUT / scheme).parent.mkdir(parents=True, exist_ok=True)
    (OUT / scheme).write_text(
        (PROJECT / scheme)
        .read_text()
        .replace(PROJECT.name, OUT.name)
        .replace("FacePass.app", "FacePassPilot.app")
    )
    lock = Path("project.xcworkspace/xcshareddata/swiftpm/Package.resolved")
    (OUT / lock).parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(PROJECT / lock, OUT / lock)


if __name__ == "__main__":
    make()
