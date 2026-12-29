"""Package only validated JPEG inputs and model resources for a local device test."""

import argparse
import hashlib
import plistlib
import shutil
from pathlib import Path

from camera import CAMERAS
from verify import verify


def collect(app: Path, local: Path, profiles: list[str]) -> dict[str, str]:
    if (
        not profiles
        or len(set(profiles)) != len(profiles)
        or set(profiles) - set(CAMERAS)
    ):
        raise ValueError("지원하는 카메라 이름을 중복 없이 지정하세요.")
    index = {}
    for profile in profiles:
        name = "core-" + profile
        src = local / "heads/inputs" / name
        index[name] = verify(src)
        dst = app / "Inputs" / name
        dst.mkdir(parents=True)
        schedule = src / "frames.tsv"
        rows = schedule.read_text(encoding="ascii").splitlines()
        if len(rows) != 400:
            raise ValueError("카메라별 기준 프레임 수가 다릅니다.")
        shutil.copyfile(schedule, dst / schedule.name)
        for line in rows:
            path = src / (line.split("\t")[0] + ".jpg")
            if path.is_symlink() or not path.is_file():
                raise ValueError("일반 파일만 담을 수 있습니다.")
            shutil.copyfile(path, dst / path.name)
    return index


def package(app: Path, profiles: list[str]):
    exe = app / "MovePassReplay"
    if app.suffix != ".app" or not exe.is_file() or set(app.iterdir()) != {exe}:
        raise ValueError("새로 빌드한 측정용 앱을 지정하세요.")
    local = Path(".local")
    index = collect(app, local, profiles)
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
    }
    (app / "Info.plist").write_bytes(plistlib.dumps(info))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("app", type=Path)
    parser.add_argument("profiles", choices=sorted(CAMERAS), nargs="+")
    args = parser.parse_args()
    package(args.app, args.profiles)
