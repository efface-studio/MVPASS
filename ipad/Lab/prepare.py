"""Download only the pinned development assets into ignored, local directories."""

from hashlib import file_digest
from pathlib import Path
from shutil import copyfileobj
from subprocess import run
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import os

HERE = Path(__file__).resolve().parents[2] / ".local" / "lab"
BASE = "https://media.githubusercontent.com/media/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface"
ORT = "https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/1.31.1/microsoft.ml.onnxruntime.1.31.1.nupkg"
MODEL = "face_recognition_sface_2021dec_int8.onnx"


def fetch(url: str, sha: str, target: Path):
    if not target.exists():
        run(["curl", "--proto", "=https", "--proto-redir", "=https", "--retry", "2", "-fsSL", url, "-o", str(target)], check=True)
    with target.open("rb") as source:
        if file_digest(source, "sha256").hexdigest() != sha:
            raise RuntimeError(f"검증 실패. {target.name} 원본과 해시를 확인하세요.")


def prepare():
    HERE.mkdir(mode=0o700, parents=True, exist_ok=True)
    with TemporaryDirectory() as temp:
        temp = Path(temp)
        archive = Path(os.environ.get("FP_LAB_ORT_ARCHIVE", temp / "ort.nupkg"))
        fetch(ORT, "6871ccbc97f3d5bdb4095a1dcec33aa78d56f6ed8de5980ef5fa1d9f2e7c679a", archive)
        fetch(f"{BASE}/{MODEL}", "2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a", HERE / MODEL)
        fetch(BASE.replace("media.githubusercontent.com/media", "raw.githubusercontent.com") + "/LICENSE",
              "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30", HERE / "SFace-LICENSE.txt")
        with ZipFile(archive) as nuget:
            (HERE / "ORT-LICENSE.txt").write_bytes(nuget.read("LICENSE"))
            nuget.extract("ThirdPartyNotices.txt", HERE)
            binary = nuget.extract("runtimes/ios/native/onnxruntime.xcframework.zip", temp)
        with ZipFile(binary) as ios:
            for platform in ("ios-arm64", "ios-arm64_x86_64-simulator"):
                prefix = f"onnxruntime.xcframework/{platform}/onnxruntime.framework/"
                for name in ios.namelist():
                    if name.startswith(prefix) and not name.endswith("/"):
                        dest = HERE / name
                        if not dest.resolve().is_relative_to(HERE.resolve()):
                            raise ValueError(name)
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        with ios.open(name) as src, dest.open("wb") as dst:
                            copyfileobj(src, dst)
        print("FacePass Lab의 로컬 모델과 실행 라이브러리를 검증했습니다.")


if __name__ == "__main__":
    prepare()
