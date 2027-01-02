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

## Android 경로

JDK 17과 Android SDK, 별도 시험 전용 에뮬레이터가 필요하다. 위와 같은 셸에서 `adb devices`로 확인한 에뮬레이터 일련번호를 `ANDROID_SERIAL`에 지정한다. `android.sh`는 에뮬레이터만 허용한다. 실서비스 설치본이나 실사용 단말에서 실행하지 않는다. DB나 서버 접속은 필요 없다.

```bash
: "${ANDROID_SERIAL:?시험 에뮬레이터를 지정하세요}"
export ANDROID_SERIAL
[[ $ANDROID_SERIAL =~ ^emulator-[0-9]+$ ]] || exit 2
[[ $(adb shell getprop ro.kernel.qemu | tr -d '\r') == 1 ]] || exit 2
python android/prepare_pilot.py
(
  cd android
  bash gradlew --no-daemon -PrgbPilot=true :app:assembleDebug :app:assembleDebugAndroidTest :app:testDebugUnitTest
  dir=app/build/rgb/outputs/apk
  adb install -t "$dir/debug/app-debug.apk"
  adb install -t "$dir/androidTest/debug/app-debug-androidTest.apk"
)

bash "$src/android.sh" compare core-{fast,fhd,five,hd,upright,wide} > "$H/out/an-core.tsv"
for scene in extended stress; do
  bash "$src/android.sh" compare "$scene-fhd" "$scene-hd" > "$H/out/an-$scene.tsv"
done
bash "$src/android.sh" compare bands-fhd > "$H/out/an-bands.tsv"
bash "$src/android.sh" motion motion-fhd extended-fhd > "$H/out/an-motion.tsv"
bash "$src/android.sh" motion short-hd extended-hd > "$H/out/an-short.tsv"
```

각 실행은 프레임 검사와 JUnit 결과를 표준 오류에 남기고 판독 TSV만 표준 출력으로 보낸다. `OK (1 test)`는 비교 실행이 끝났다는 뜻이다. 그 안에서 잘못 선택한 얼굴이나 미완료 촬영이 있을 수 있다.

## 검증 및 집계

```bash
export PYTHONPATH="$PWD/evaluation"
python -m unittest discover -s evaluation/heads -p 'test_*.py'
python evaluation/heads/export_metrics.py "$H/metrics"
```

`export_metrics.py`는 같은 출력 폴더가 있으면 중단한다. `--base`로 다른 `inputs`와 `out`의 상위 경로를 지정할 수 있다. 14개 입력 묶음, 지정된 18개 판독 이력만 사용한다. 초기 `core` 기록은 순서 대조 전 버전이므로 정순 명단만 있다. 현재 재생기는 추가 명단에도 점수를 계산하지만 표준 집계는 똑같이 정순 명단만 읽는다. 신원 선택은 Swift·Kotlin 대조기가 반환한 결과를 사용한다. `diagnostics.csv`의 별도 점수로 다시 판정하지 않는다.

| 출력 | 읽는 법 |
| --- | --- |
| `observations.csv`, `queries.csv` | 카메라별 정적 프레임과 표준 방문 1건당 1행. 등록 프레임은 `reference`, 방문 프레임은 `probe` |
| `static.csv` | 해상도, 거리, 자세, 인물별 부분 집계. `scope`가 다른 행을 합산할 수 없다 |
| `galleries.csv`, `transfer.csv` | 개인별·순서별 등록 가능성 및 등록 화질과 방문 화질을 바꾼 대조 |
| `pixels.csv` | 검출된 프레임의 실제 폭, 3장 모두 측정된 방문의 폭 중앙값. 2m와 2.65m 누적 범위를 구분 |
| `enrollments.csv`, `scans.csv` | 연속 영상의 시도별 결과. `ap-solo`에만 방향 표본 수가 있고 `ap-pairs`에는 성공 후 후속 비교가 있다 |
| `attempts.csv`, `visits.csv` | 연속 등록 거리별 요약 및 후속 대조. `mm`이 비어 있는 행이 해당 명단의 전체 방문 |
| `diagnostics.csv`, `roc-ap.csv`, `roc-an.csv` | 진단용 1대1 지표와 동점 단위 ROC. 빈 `score_ge`는 전체 거부 시작점 |
| `checksums.csv`, `raw/` | 입력 묶음 및 판독 TSV의 지문, 예정표와 판독 TSV. 사진과 개인별 벡터는 포함하지 않는다 |

명단은 `member`, 처음부터 등록에 쓰지 않은 E·F·K·L은 `unseen`, 나머지 후보 중 현재 명단에 없는 사람은 `not_in_gallery`로 구분한다. `tie`는 선두 한 명을 정할 수 없는 장면이다. `*_incomplete`에는 정적 자료의 표본 부족 또는 연속 영상이 끝날 때까지 판정이 없었던 경우가 들어간다.

- [첫 측정 결과와 해석](../../docs/results/heads-444.md)
- [3D 모델 파일과 오프라인 뷰어 만들기](VIEWER.md)
- [후보별 대조와 독립 시험 재현](COMPARE.md)

## 명단과 고정 영상의 추가 검증

[부록 및 실기기 자료 준비 확인표](../../docs/results/heads-444-appendix.md)에 사용한 표는 아래와 같이 만든다. 저장된 `metrics`의 판독 로그 6개와 원래의 공개 메시가 필요하다. 카메라나 인증 모델을 다시 실행하지 않는다. 다른 실험에서 생성한 표에는 이 결과 문서를 그대로 붙이지 않는다.

```bash
export PYTHONPATH="$PWD/evaluation"
python evaluation/heads/export_audit.py "$H/metrics" "$H/metrics/audit"
```
