# 합성 3D 얼굴을 이용한 오프라인 카메라 시험

실회원, 운영 키오스크, 서버와 연결하지 않는다. 렌더링은 카메라의 투영과 모델의 동작을 반복해서 확인하는 용도다. 실기기에서 측정한 생체 인증률이나 위변조 방어 성능으로 해석하지 않는다.

## 공개 3D 자료 준비

Python 3.12 이상의 전용 가상환경에서 저장소 루트를 기준으로 실행한다.

```bash
python3 -m venv .local/heads-venv
source .local/heads-venv/bin/activate
python -m pip install --only-binary=:all: -r evaluation/heads/requirements.txt
python evaluation/heads/assets.py
```

- [MakeHuman hm08](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data)에서 기본 메시, 눈과 표정·형태 변형 자료를 읽는다.
- [MakeHuman System Assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html)의 피부, 홍채, 눈썹, 속눈썹, 치아, 헤어 재질과 메시를 사용한다. [핵심 자료 이용 조건](https://static.makehumancommunity.org/about/license.html)은 CC0다.
- 다운로드한 두 파일은 최초 실행과 재실행 모두 SHA-256을 확인한다. 원본 및 렌더링 결과는 Git 추적에서 제외되는 `.local/heads`에만 둔다. 외부 패키지의 스크립트는 실행하지 않는다.

## 고정 장면 만들기

Apple Silicon Mac의 Bash에서 위 가상환경을 활성화하고 저장소 루트에서 실행한다. 원본·결과가 남아 있으면 별도 작업 디렉터리에서 시작한다. 입력만 약 2.7GiB가 들며 SDK, 에뮬레이터, 빌드 공간은 별도다.

```bash
set -eu
umask 077
export PYTHONPATH="$PWD/evaluation"
H="$PWD/.local/heads"
src=evaluation/heads
test ! -e "$H/inputs"
mkdir -p "$H/out"
clang++ -O3 -std=c++17 -dynamiclib "$src/raster.cpp" -o "$H/raster.dylib"
python "$src/check_mesh.py"
python -m unittest discover -s "$src" -p 'test_*.py'
for cam in fast fhd five hd upright wide; do
  python "$src/produce.py" core "$cam"
done
for scene in extended stress; do
  for cam in fhd hd; do
    python "$src/produce.py" "$scene" "$cam"
  done
done
for scene in bands motion laps; do
  python "$src/produce.py" "$scene" fhd
done
python "$src/produce.py" short hd
python "$src/verify.py" "$H"/inputs/*
```

- `core`는 6개 가상 카메라와 6명, `extended`는 HD·FHD와 12명을 비교한다. `stress`는 각도·안경·조명·여러 사람, `bands`는 측정된 폭에 따라 나중에 묶을 거리별 입력이다.
- `short`는 HD, `motion`은 FHD에서 원을 그리는 5.4초 동작이다. `laps`는 FHD의 첫 구간을 그대로 두고 반대 방향으로 한 번 더 돌아 10.2초가 된다. 뒤따르는 방문은 모두 1.5초다.
- `frames.tsv`의 열은 장면과 프레임 번호, 과업, 카메라, 가상 인물, 거리(mm), 조건, 입력 시각(ms), 깊이 자료 유무 순서다. 각 `checksum`은 순서대로 읽은 JPEG 및 압축 해제한 깊이의 바이트에 마지막으로 번호표를 더한 SHA-256이다. 라이브러리와 컴파일러가 바뀌면 결과가 달라질 수 있다.

## Apple 경로

설치된 Xcode, C++ 컴파일러 및 macOS용 ONNX Runtime이 필요하다. `prepare.py`가 검증한 같은 패키지에서 macOS용 라이브러리를 읽는다. 키오스크 앱이나 기기 서명은 사용하지 않는다.

```bash
export FP_LAB_ORT_ARCHIVE="$H/ort.nupkg"
python ipad/Lab/prepare.py
python -c 'from ipad.Pilot.prepare import prepare_motion; prepare_motion()'
unzip -p "$FP_LAB_ORT_ARCHIVE" runtimes/osx-arm64/native/libonnxruntime.dylib > "$H/libonnxruntime.dylib"

for scene in core extended stress bands; do
  bash "$src/apple.sh" "$H" compare "$H/inputs/$scene"-* > "$H/out/ap-$scene.tsv"
done
for mode in rgb mesh plane absent; do
  bash "$src/apple.sh" "$H" motion "$mode" "$H/inputs/motion-fhd" "$H/inputs/extended-fhd" > "$H/out/ap-$mode.tsv"
done
bash "$src/apple.sh" "$H" motion rgb "$H/inputs/short-hd" "$H/inputs/extended-hd" > "$H/out/ap-short.tsv"
bash "$src/apple.sh" "$H" motion mesh "$H/inputs/laps-fhd" "$H/inputs/extended-fhd" > "$H/out/ap-laps.tsv"
for mode in solo pairs; do
  bash "$src/apple.sh" "$H" motion "$mode" "$H/inputs/laps-fhd" > "$H/out/ap-$mode.tsv"
done
```

`rgb`는 영상만 사용한다. `mesh`는 가상 깊이, `plane`은 일정 거리의 평면, `absent`는 모두 0인 깊이 격자다. `solo`와 `pairs`는 매 등록마다 명단을 비우며, 후자만 성공한 등록마다 독립적인 방문 대조를 수행한다.
