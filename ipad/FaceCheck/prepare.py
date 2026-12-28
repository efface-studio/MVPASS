"""Build the independent MoveFace client without kiosk or attendance flows."""

import hashlib
import json
import plistlib
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "FacePassLab.xcodeproj"
OUT = ROOT / "FaceCheck.xcodeproj"
PRODUCT = "FaceCheck"
APP_ID = "kr.mvpass.face"
MODEL = "face_recognition_sface_2021dec_int8.onnx"
ORIENTATIONS = " ".join(
    "UIInterfaceOrientation" + side
    for side in ("Portrait", "LandscapeLeft", "LandscapeRight", "PortraitUpsideDown")
)


def make():
    model = ROOT.parent / ".local" / "lab" / MODEL
    if not model.is_file() or hashlib.sha256(model.read_bytes()).hexdigest() != (
        "2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a"
    ):
        raise ValueError("먼저 ipad/Lab/prepare.py로 시험 모델을 준비하세요.")
    tree = json.loads(
        subprocess.check_output(
            ["plutil", "-convert", "json", "-o", "-", TEMPLATE / "project.pbxproj"]
        )
    )
    nodes = tree["objects"]

    def only(kind):
        (item,) = (n for n in nodes.values() if n["isa"] == kind)
        return item

    def keep(phase, names):
        phase = only(phase)
        available = {
            Path(nodes[nodes[obj]["fileRef"]]["path"]).name: obj
            for obj in phase["files"]
        }
        phase["files"] = [available[name] for name in names]
        return phase

    # The matcher is shared. Do not link Station, PilotContext, offline storage or visit reporting.
    sources = keep(
        "PBXSourcesBuildPhase",
        (
            "Engine.swift",
            "VisionFrame.swift",
            "TrialFlow.swift",
            "TrialAttendance.swift",
            "Embedder.swift",
            "SFace.cpp",
        ),
    )
    resources = keep(
        "PBXResourcesBuildPhase",
        (
            MODEL,
            "ORT-LICENSE.txt",
            "SFace-LICENSE.txt",
            "ThirdPartyNotices.txt",
            "Assets.xcassets",
        ),
    )
    only("PBXNativeTarget").update(name=PRODUCT, productName=PRODUCT)
    for path in (
        "Pilot/CircularEnrollment.swift",
        "Pilot/EnrollmentSession.swift",
        "Pilot/EmptyScene.swift",
        "Pilot/PilotCamera.swift",
        "Pilot/RotationOverlay.swift",
        "Pilot/FaceCaptureView.swift",
        "Pilot/FaceSound.swift",
        *sorted(
            str(p.relative_to(ROOT))
            for p in (ROOT / "Pilot/Sounds").glob("*.wav")
            if p.stem not in {"attended", "recordFailed"}
        ),
        "FacePass/DeviceAPI.swift",
        "FacePass/DeviceStore.swift",
        "Sources/FacePassCore/ResponseBuffer.swift",
        "FaceCheck/FaceCheck.swift",
        "FaceCheck/CaptureReading.swift",
        "FaceCheck/MoveFaceService.swift",
        "FaceCheck/MoveFaceView.swift",
        "FaceCheck/PrivacyInfo.xcprivacy",
    ):
        ref, entry = [
            hashlib.sha256((path + tag).encode()).hexdigest()[:24].upper()
            for tag in ("ref", "build")
        ]
        if ref in nodes or entry in nodes or not (ROOT / path).is_file():
            raise ValueError(path)
        resource = path.endswith((".xcprivacy", ".wav"))
        nodes[ref] = {
            "isa": "PBXFileReference",
            "path": path,
            "sourceTree": "SOURCE_ROOT",
            "lastKnownFileType": {".xcprivacy": "text.xml", ".wav": "audio.wav"}.get(
                Path(path).suffix, "sourcecode.swift"
            ),
        }
        nodes[entry] = {"isa": "PBXBuildFile", "fileRef": ref}
        phase = resources if resource else sources
        phase["files"].append(entry)

    configs = 0
    for node in nodes.values():
        if node.get("path") == "FacePassLab.app":
            node["path"] = PRODUCT + ".app"
        if node.get("path") == "FacePass/Assets.xcassets":
            node.update(path="FaceCheck/Assets.xcassets", sourceTree="SOURCE_ROOT")
        settings = node.get("buildSettings", {})
        if settings.get("PRODUCT_BUNDLE_IDENTIFIER") != "studio.efface.facepass.lab":
            continue
        configs += 1
        settings.pop("INFOPLIST_KEY_NSLocalNetworkUsageDescription", None)
        settings.pop("INFOPLIST_KEY_NSFaceIDUsageDescription", None)
        settings.update(
            PRODUCT_NAME=PRODUCT,
            PRODUCT_BUNDLE_IDENTIFIER=APP_ID,
            SWIFT_ACTIVE_COMPILATION_CONDITIONS="$(inherited) MVPASS_FACE_TRIAL MVPASS_FACE_CHECK",
            MARKETING_VERSION="1.0",
            CURRENT_PROJECT_VERSION="10",
            SKIP_INSTALL="NO",
            INFOPLIST_KEY_CFBundleDisplayName="무브페이스",
            INFOPLIST_KEY_NSCameraUsageDescription="테스트와 무브패스 얼굴 등록·인식에 전면 카메라를 사용해요. 사진과 깊이 영상은 저장하거나 전송하지 않아요.",
            INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone=ORIENTATIONS,
            INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad=ORIENTATIONS,
        )
    if configs != 2:
        raise ValueError("테스트 앱의 서명 설정을 확인하세요.")
    scheme = Path("xcshareddata/xcschemes")
    (OUT / scheme).mkdir(parents=True, exist_ok=True)
    (OUT / "project.pbxproj").write_bytes(plistlib.dumps(tree))
    (OUT / scheme / "FaceCheck.xcscheme").write_text(
        (TEMPLATE / scheme / "FacePassLab.xcscheme")
        .read_text()
        .replace("FacePassLab", PRODUCT)
    )


if __name__ == "__main__":
    make()
