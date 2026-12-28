"""Compare the RGB pilot's preprocessing on an Apple silicon Mac. No kiosk API."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = "https://raw.githubusercontent.com/google-ai-edge/mediapipe/v1.5.0/Package.swift"
BUNDLE = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
PARTS = {"Common", "Vision", "Runtime", "GraphRuntime", "GpuRuntime"}


def run(*cmd):
    subprocess.run(cmd, cwd=ROOT, check=True)


def fetch(url, path, sha):
    run("curl", "-q", "--proto", "=https", "-fsSL", "--retry", "2", "--max-time", "180",
        "--max-filesize", "32000000", "-o", path, url)
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != sha:
            raise ValueError(f"Integrity check failed for {path.name}")


def prepare(work):
    manifest = work / "Package.swift"
    fetch(MANIFEST, manifest, "3868d47a08149382c995fdc86bbf91c2f051fbd5982bc9d8774b04990930bf1a")
    fetch(BUNDLE, work / "face_landmarker.task",
          "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff")
    fetch("https://storage.googleapis.com/mediapipe-assets/portrait.jpg", work / "portrait.jpg",
          "a6f11efaa834706db23f275b6115058fa87fc7f14362681e6abe14e82749de3e")
    flags = []
    for part in sorted(PARTS):
        name = "MediaPipeTasks" + part
        match = re.search(
            r'url: "(https://dl.google.com/cpdc/[\d-]+/' + name +
            r'-1\.5\.0\.xcframework\.zip)",\s+checksum: "([a-f0-9]{64})"', manifest.read_text()
        )
        if match is None:
            raise ValueError(f"No pinned binary for {name}")
        path = work / (name + ".zip")
        fetch(match[1], path, match[2])
        run("unzip", "-q", path, name + ".xcframework/macos-arm64/*", "-d", work)
        directory = work / (name + ".xcframework") / "macos-arm64"
        flags.extend(["-F", directory, "-framework", name, "-Xlinker", "-rpath", "-Xlinker", directory])
    return flags


def compare(work, runtime):
    flags = prepare(work)
    lab = ROOT / ".local/lab"
    for src in [lab / "face_recognition_sface_2021dec_int8.onnx", ROOT / ".local/motion/minifasnet_v2.onnx"]:
        (work / src.name).symlink_to(src.resolve(strict=True))
    (work / "libonnxruntime.1.dylib").symlink_to((runtime / "libonnxruntime.dylib").resolve(strict=True))
    vision = (ROOT / "ipad/FacePass/VisionFrame.swift").read_text()
    (work / "Vision.swift").write_text(vision.split("final class FeedView")[0])
    headers = lab / "onnxruntime.xcframework/ios-arm64/onnxruntime.framework/Headers"
    for source, obj in [("Lab/SFace", "embed.o"), ("Pilot/Presentation", "pad.o")]:
        run("clang++", "-O3", "-std=c++17", "-I", headers, "-c", "ipad/" + source + ".cpp", "-o", work / obj)
    files = ["Lab/TrialFlow", "Lab/TrialAttendance", "Lab/Embedder", "Pilot/CircularEnrollment",
             "Pilot/RGBInput", "Pilot/RGBPresence", "Pilot/RelativeDepth", "Pilot/PresentationCheck",
             "Pilot/RGBSession", "Pilot/PresentationModel"]
    run("swiftc", "-O", "-DMVPASS_DEVICE_BENCH", "-DMVPASS_FACE_TRIAL", "-import-objc-header",
        "ipad/Pilot/FaceModels.h", "ipad/Sources/FacePassCore/Engine.swift",
        *("ipad/" + f + ".swift" for f in files), work / "Vision.swift",
        "evaluation/device/LandmarkDetector.swift", "evaluation/device/LandmarkReplay.swift",
        work / "pad.o", work / "embed.o", "-L", runtime, "-lonnxruntime", "-lc++",
        "-Xlinker", "-rpath", "-Xlinker", work, *flags, "-o", work / "compare")
    for mode in ("vision", "mesh", "hybrid", "targeted"):
        run(work / "compare", mode, work / "face_landmarker.task", work / "portrait.jpg",
            "ops/product-film/enroll/scan.mp4", "web/public/product/check-in.webp")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", type=Path, help="Directory with the pinned macOS ONNX Runtime dylib")
    args = parser.parse_args()
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as folder:
        compare(Path(folder), args.runtime.resolve(strict=True))
