"""Prepare pinned test-only models. Keep all downloads out of the source tree."""

import os
import runpy
import shutil
import subprocess
from hashlib import file_digest
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".local"
OUT = CACHE / "android-rgb"
MP = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
PINS = {
    name: sha
    for sha, name in (
        row.split()
        for row in Path(__file__).with_name("pilot.sha256").read_text().splitlines()
    )
}


def check(path):
    with path.open("rb") as stream:
        if file_digest(stream, "sha256").hexdigest() != PINS[path.name]:
            raise ValueError(f"검증 실패 {path.name}")


def stage(tmp, name, source, url=None):
    dest = OUT / name
    if dest.exists():
        check(dest)
        return
    file = tmp / name
    if source.is_file():
        shutil.copyfile(source, file)
    elif url:
        subprocess.run(
            [
                "curl",
                "-q",
                "-fsSL",
                "--proto",
                "=https",
                "--proto-redir",
                "=https",
                "--retry",
                "2",
                "--max-time",
                "120",
                "--max-filesize",
                "16000000",
                "-o",
                file,
                url,
            ],
            check=True,
        )
    else:
        raise FileNotFoundError(name)
    check(file)
    file.replace(dest)


def main():
    os.umask(0o077)
    OUT.mkdir(mode=0o700, parents=True, exist_ok=True)
    lab = runpy.run_path(str(ROOT / "ipad/Lab/prepare.py"))
    pilot = runpy.run_path(str(ROOT / "ipad/Pilot/prepare.py"))
    cached = CACHE / "lab"
    with TemporaryDirectory(dir=CACHE) as folder:
        tmp = Path(folder)
        # Open Model Zoo anti-spoof-mn3, original ONNX and upstream Apache 2.0 license.
        stage(
            tmp, "anti-spoof-mn3.onnx", CACHE / "anti-spoof-mn3.onnx",
            "https://storage.openvinotoolkit.org/repositories/open_model_zoo/public/"
            "2022.1/anti-spoof-mn3/anti-spoof-mn3.onnx",
        )
        stage(
            tmp, "anti-spoof-mn3-LICENSE.txt", CACHE / "anti-spoof-mn3-LICENSE.txt",
            "https://raw.githubusercontent.com/kirillProkofiev/training_extensions/"
            "kp/antispoofing/LICENSE",
        )
        stage(tmp, "face_landmarker.task", CACHE / "face_landmarker.task", MP)
        stage(tmp, "MediaPipe-Notice.txt", ROOT / "android/MediaPipe-Notice.txt")
        stage(
            tmp, lab["MODEL"], cached / lab["MODEL"], lab["BASE"] + "/" + lab["MODEL"]
        )
        base = lab["BASE"].replace(
            "media.githubusercontent.com/media", "raw.githubusercontent.com"
        )
        stage(tmp, "SFace-LICENSE.txt", cached / "SFace-LICENSE.txt", base + "/LICENSE")
        for name, (src, digest) in pilot["MOTION_FILES"].items():
            if PINS[name] != digest:
                raise ValueError("일반 카메라 검증 모델의 버전을 확인해 주세요.")
            stage(tmp, name, CACHE / "motion" / name, pilot["MOTION_SOURCE"] + src)
        stage(tmp, "MiniFASNet-Notice.txt", ROOT / "ipad/Pilot/MiniFASNet-Notice.txt")
        for name, member in [
            ("ORT-LICENSE.txt", "LICENSE"),
            ("ThirdPartyNotices.txt", "ThirdPartyNotices.txt"),
        ]:
            if (cached / name).is_file() or (OUT / name).is_file():
                stage(tmp, name, cached / name)
                continue
            archive = Path(os.environ.get("FP_LAB_ORT_ARCHIVE", tmp / "runtime.nupkg"))
            lab["fetch"](
                lab["ORT"],
                "6871ccbc97f3d5bdb4095a1dcec33aa78d56f6ed8de5980ef5fa1d9f2e7c679a",
                archive,
            )
            with ZipFile(archive) as package:
                (tmp / name).write_bytes(package.read(member))
            check(tmp / name)
            (tmp / name).replace(OUT / name)
    if {p.name for p in OUT.iterdir()} != set(PINS):
        raise ValueError("시험 모델 폴더의 추가 파일을 확인해 주세요.")
    print("Android 시험 모델 4종과 고지 파일 검증 완료")


if __name__ == "__main__":
    main()
