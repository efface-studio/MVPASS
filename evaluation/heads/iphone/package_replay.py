"""Package only validated JPEG inputs and model resources for a local device test."""

import argparse
import hashlib
import plistlib
import shutil
from pathlib import Path

from camera import CAMERAS
from scale import SENSORS
from verify import verify

# Only the disclosed development sets. Never package a sealed holdout.
STUDIES = {
    "core": (tuple(CAMERAS), 400),
    "third": (tuple(CAMERAS), 180),
    "scale": (SENSORS, 291),
}


def collect(
    app: Path,
    local: Path,
    profiles: list[str],
    study: str = "core",
    inputs: Path | None = None,
) -> dict[str, str]:
    if study not in STUDIES:
        raise ValueError("지원하는 시험 종류를 지정하세요.")
    cameras, frames = STUDIES[study]
    if (
        not profiles
        or len(set(profiles)) != len(profiles)
        or set(profiles) - set(cameras)
    ):
        raise ValueError("지원하는 카메라 이름을 중복 없이 지정하세요.")
    root = (
        inputs
        if inputs is not None
        else local / "heads" / ("inputs" if study == "core" else study)
    )
    index = {}
    for profile in profiles:
        name = f"{study}-{profile}"
        src = root / name
        index[name] = verify(src)
        dst = app / "Inputs" / name
        dst.mkdir(parents=True)
        schedule = src / "frames.tsv"
        rows = schedule.read_text(encoding="ascii").splitlines()
        if len(rows) != frames:
            raise ValueError("카메라별 기준 프레임 수가 다릅니다.")
        shutil.copyfile(schedule, dst / schedule.name)
        for line in rows:
            path = src / (line.split("\t")[0] + ".jpg")
            if path.is_symlink() or not path.is_file():
                raise ValueError("일반 파일만 담을 수 있습니다.")
            shutil.copyfile(path, dst / path.name)
    return index


def package(
    app: Path, profiles: list[str], study: str = "core", inputs: Path | None = None
):
    exe = app / "MovePassReplay"
    if app.suffix != ".app" or not exe.is_file() or set(app.iterdir()) != {exe}:
        raise ValueError("새로 빌드한 측정용 앱을 지정하세요.")
    local = Path(".local")
    index = collect(app, local, profiles, study, inputs)
    for name in (
        "lab/face_recognition_sface_2021dec_int8.onnx",
        "lab/ORT-LICENSE.txt",
        "lab/SFace-LICENSE.txt",
        "lab/ThirdPartyNotices.txt",
        "motion/minifasnet_v2.onnx",
        "motion/MiniFASNet-LICENSE.txt",
    ):
        shutil.copyfile(local / name, app / Path(name).name)
    with exe.open("rb") as binary:
        source = hashlib.file_digest(binary, "sha256").hexdigest()
    info = {
        "CFBundleDevelopmentRegion": "ko",
        "CFBundleDisplayName": "무브패스 측정",
        "CFBundleExecutable": exe.name,
        "CFBundleIdentifier": "studio.efface.facepass.headreplay",
        "CFBundleName": exe.name,
        "CFBundleInfoDictionaryVersion": "6.0",
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": "1.0",
        "CFBundleVersion": "1",
        "CFBundleSupportedPlatforms": ["iPhoneOS"],
        "MinimumOSVersion": "16.0",
        "LSRequiresIPhoneOS": True,
        "UIDeviceFamily": [1, 2],
        "UILaunchScreen": {},
        "UIRequiredDeviceCapabilities": ["arm64"],
        "ReplaySource": source,
        "ReplayInputs": index,
        "ReplayStudy": study,
    }
    (app / "Info.plist").write_bytes(plistlib.dumps(info))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("app", type=Path)
    parser.add_argument("--study", choices=tuple(STUDIES), default="core")
    parser.add_argument("--inputs", type=Path)
    parser.add_argument("profiles", choices=sorted(CAMERAS), nargs="+")
    args = parser.parse_args()
    package(args.app, args.profiles, args.study, args.inputs)
