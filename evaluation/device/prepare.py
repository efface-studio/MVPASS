"""Build a disposable measurement target against an unmodified iOS source tree."""

import argparse
import hashlib
import json
import plistlib
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[1]
NAME = "FacePassBench.xcodeproj"
LAB = "FacePassLab.xcodeproj"
BUNDLE = "studio.efface.facepass.benchmark"


def prepare(root: Path, variant: str, field: bool):
    ipad = root / "ipad"
    src = ipad / LAB
    out = ipad / NAME
    tree = json.loads(
        subprocess.check_output(
            ["plutil", "-convert", "json", "-o", "-", src / "project.pbxproj"]
        )
    )
    nodes = tree["objects"]
    files = {
        "Engine.swift",
        "VisionFrame.swift",
        "Embedder.swift",
        "SFace.cpp",
        "TrialFlow.swift",
        "TrialAttendance.swift",
    }
    (sources,) = (n for n in nodes.values() if n["isa"] == "PBXSourcesBuildPhase")
    (resources,) = (n for n in nodes.values() if n["isa"] == "PBXResourcesBuildPhase")
    selected = {
        Path(nodes[nodes[ref]["fileRef"]]["path"]).name: ref for ref in sources["files"]
    }
    sources["files"] = [selected[name] for name in sorted(files)]

    def add(path, kind, phase):
        ref, obj = [
            hashlib.sha256((path.name + suffix).encode()).hexdigest()[:24].upper()
            for suffix in ("ref", "obj")
        ]
        if not path.is_file() or ref in nodes or obj in nodes:
            raise ValueError(path)
        nodes[ref] = {
            "isa": "PBXFileReference",
            "path": str(path),
            "sourceTree": "<absolute>",
            "lastKnownFileType": kind,
        }
        nodes[obj] = {"isa": "PBXBuildFile", "fileRef": ref}
        phase["files"].append(obj)

    if field:
        for name in ("PilotCamera.swift", "EmptyScene.swift"):
            add(SOURCE / "ipad/Pilot" / name, "sourcecode.swift", sources)
        for name in ("Field.swift", "FieldTrace.swift"):
            add(HERE / name, "sourcecode.swift", sources)
    else:
        # Vision's default inference context may be unavailable on Simulator.
        # Restrict the override to the generated CPU timing target on Simulator.
        view = ipad / "FacePass/VisionFrame.swift"
        text = view.read_text()
        line = "let detection = VNDetectFaceLandmarksRequest()"
        if text.count(line) != 1:
            raise ValueError(view)
        line2 = "let rectangles = VNDetectFaceRectanglesRequest()"
        if line2 in text:
            text = text.replace(
                line2,
                line2
                + """
            #if targetEnvironment(simulator)
            rectangles.selectSimulatorCPU()
            #endif""",
            )
        out.mkdir(exist_ok=True)
        copy = out / "BenchmarkVision.swift"
        copy.write_text(
            text.replace(
                line,
                line
                + """
        #if targetEnvironment(simulator)
        detection.selectSimulatorCPU()
        #endif""",
            )
        )
        sources["files"].remove(selected["VisionFrame.swift"])
        add(copy, "sourcecode.swift", sources)
        for name in ("Bench.swift", "BenchApp.swift", "Sequences.swift"):
            add(HERE / name, "sourcecode.swift", sources)
        add(SOURCE / "web/public/product/check-in.webp", "file", resources)
    for node in nodes.values():
        bs = node.get("buildSettings", {})
        if bs.get("PRODUCT_BUNDLE_IDENTIFIER") != "studio.efface.facepass.lab":
            continue
        for name in list(bs):
            if name.startswith("INFOPLIST_KEY_NS"):
                del bs[name]
        bs.update(
            PRODUCT_BUNDLE_IDENTIFIER=BUNDLE,
            SKIP_INSTALL="YES",
            INFOPLIST_KEY_CFBundleDisplayName="MVPASS 측정",
            SWIFT_ACTIVE_COMPILATION_CONDITIONS="$(inherited) " + variant.upper(),
        )
        if field:
            bs.update(
                PRODUCT_BUNDLE_IDENTIFIER="studio.efface.facepass.field",
                INFOPLIST_KEY_CFBundleDisplayName="MVPASS 현장 시험",
                INFOPLIST_KEY_NSCameraUsageDescription="동의한 참여자의 얼굴 등록과 기기 내 성능 측정에만 사용합니다.",
            )
            bs["SWIFT_ACTIVE_COMPILATION_CONDITIONS"] += " MVPASS_FIELD_TEST"
        else:
            bs["CURRENT_PROJECT_VERSION"] = "11"
            bs["SWIFT_ACTIVE_COMPILATION_CONDITIONS"] += " MVPASS_SEQUENCE_BENCH"
    out.mkdir(exist_ok=True)
    (out / "project.pbxproj").write_bytes(plistlib.dumps(tree))
    scheme = Path("xcshareddata/xcschemes/FacePassLab.xcscheme")
    (out / scheme).parent.mkdir(parents=True, exist_ok=True)
    (out / scheme).write_text((src / scheme).read_text().replace(LAB, NAME))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("variant", choices=("before", "after"))
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--field", action="store_true")
    args = parser.parse_args()
    prepare(args.source.resolve(), args.variant, args.field)
