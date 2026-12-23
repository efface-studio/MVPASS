"""Pinned, local-only research assets. No new models in kiosk installers."""

import hashlib
import os
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from ipad.Lab.prepare import BASE, MODEL, ORT, fetch

HERE = ROOT / ".local" / "range"
YUNET = BASE.replace("face_recognition_sface", "face_detection_yunet")
RAW = YUNET.replace("media.githubusercontent.com/media", "raw.githubusercontent.com")
PAD = "https://storage.openvinotoolkit.org/repositories/open_model_zoo/public/2022.1/anti-spoof-mn3"
LICENSE = "https://raw.githubusercontent.com/kprokofi/light-weight-face-anti-spoofing/master/LICENSE"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def prepare():
    os.umask(0o077)
    assets = HERE / "assets"
    assets.mkdir(exist_ok=True, parents=True)
    archive = Path(os.environ.get("FP_LAB_ORT_ARCHIVE", HERE / "ort.nupkg"))
    fetch(
        ORT, "6871ccbc97f3d5bdb4095a1dcec33aa78d56f6ed8de5980ef5fa1d9f2e7c679a", archive
    )
    fetch(
        f"{BASE}/{MODEL}",
        "2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a",
        assets / "sface.onnx",
    )
    fetch(
        f"{YUNET}/face_detection_yunet_2026may.onnx",
        "ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0",
        assets / "yunet.onnx",
    )
    fetch(
        f"{PAD}/anti-spoof-mn3.onnx",
        "c4c99af04603b62d7e44f6f4daeb33e0daeccc696008c0b1d62f6f5cebbb3262",
        assets / "pad.onnx",
    )
    fetch(
        RAW + "/LICENSE",
        "c83b8120c50ccbd4c4f96edf53141bdd566ebb8f8e9227e415326aa1b1aba958",
        assets / "YuNet-LICENSE.txt",
    )
    fetch(
        RAW.replace("face_detection_yunet", "face_recognition_sface") + "/LICENSE",
        "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
        assets / "SFace-LICENSE.txt",
    )
    fetch(
        LICENSE,
        "36bbbe52e0602c3ce36f4ecfd6f8cd7d1ae334217e436ed4692a8de27e3de6a8",
        assets / "PAD-LICENSE.txt",
    )
    with ZipFile(archive) as ort:
        for name in ort.namelist():
            if name.startswith("build/native/include/") and name.endswith(".h"):
                ort.extract(name, HERE)
        for name in [
            "runtimes/osx-arm64/native/libonnxruntime.dylib",
            "runtimes/android/native/onnxruntime.aar",
            "runtimes/win-x64/native/onnxruntime.dll",
            "runtimes/win-x64/native/onnxruntime.lib",
        ]:
            ort.extract(name, HERE)
        (assets / "ORT-LICENSE.txt").write_bytes(ort.read("LICENSE"))
        ort.extract("ThirdPartyNotices.txt", assets)
    with ZipFile(HERE / "runtimes/android/native/onnxruntime.aar") as aar:
        for abi in ("arm64-v8a", "x86_64"):
            aar.extract(f"jni/{abi}/libonnxruntime.so", HERE)
    if digest(ROOT / "web/public/product/check-in.webp") != (
        "4485593fba3f0759bd8233edc56204285fdd57605dde3f3bea6016bdeabfcd20"
    ):
        raise ValueError("기존 예시 이미지가 바뀌었습니다. 기준 좌표를 확인하세요.")
    subprocess.run(
        ["swift", "evaluation/range/Seed.swift", str(assets / "sample.bgra")],
        cwd=ROOT,
        check=True,
    )
    sample = digest(assets / "sample.bgra")
    if sample != "d9be964de0aec63e5fe5d410ca0728bac0b8b44a6ac225573abf3147e58eadc9":
        raise ValueError(
            "비교용 픽셀이 재현되지 않았습니다. 색공간과 이미지 디코더를 확인하세요."
        )
    print("입력 고정용 데모 이미지 SHA-256", sample)


if __name__ == "__main__":
    prepare()
