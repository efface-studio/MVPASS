"""Generate the shared kiosk with the permission-gated camera pilot."""

import hashlib
import json
import plistlib
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROJECT = ROOT / "FacePass.xcodeproj"
OUT = ROOT / "FacePassPilot.xcodeproj"
ASSETS = "../.local/lab"
MODEL = "face_recognition_sface_2021dec_int8.onnx"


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
            SWIFT_ACTIVE_COMPILATION_CONDITIONS="$(inherited) MVPASS_FACE_TRIAL",
            MARKETING_VERSION="0.5.8",
            CURRENT_PROJECT_VERSION="39",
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
