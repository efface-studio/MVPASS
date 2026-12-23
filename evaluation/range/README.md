# 1080p RGB 비교 시험

[2026년 12월 23일 측정 결과](../../docs/results/range-172.md) · [현장 시험](../device/README.md)

이 도구는 카메라를 사용하지 않는다. 입력은 사이트의 예시 사진 한 장으로 고정한다. CLI, 별도 iOS 측정 앱, 공통 C++ 코어에는 회원 조회, 인증 승인, 출석 전송, 도어 제어 경로가 없다. 모델과 시험 앱은 승인된 내부 시험 기기에서만 사용하고 키오스크 설치본과 OTA에 넣지 않는다.

## 무엇을 비교하나

1. 기준 경로는 기존 iPhone 시험 앱의 Vision 검출, 정렬, SFace 특징 추출을 실행한다. 깊이는 사용하지 않는다.
2. 새 실험 경로는 [YuNet](https://raw.githubusercontent.com/opencv/opencv_zoo/main/models/face_detection_yunet/README.md)으로 전체 화면의 얼굴 수를 확인하고 한 명일 때만 원본 영역을 224×224로 다시 읽는다. 두 검출의 범위와 중심이 일치해야 한다. 5점 기하 추정이 불안정하면 문맥을 조금 넓혀 한 번만 반전 검출한 후 원래 축으로 복원한다. 기하·가림·초점·빛 조건을 통과한 영상에서 원본을 112×112로 정렬한다. 임베딩은 L2 정규화한 SFace INT8 모델의 128차원 출력이다.
3. 등록 시험은 정면, 왼쪽, 오른쪽, 위, 아래 순으로 각 3장 이상을 160ms 간격으로 관측한다. 회전 방향은 비반전 입력과 본인의 시점을 기준으로 하고 방향 전환 때는 정면으로 돌아온 것을 확인한다. 자세, 상호 일치, 품질을 고려해 실제 관측 하나씩 고른다. 테스트에서는 합성 좌표와 단위 벡터로 순서와 거절 조건을 확인한다. 사진 반전으로 새 방향을 등록하지 않는다.
4. 비교 시험은 180ms 간격의 서로 다른 3개 관측 모두에서 동일한 단일 후보를 요구한다. 새 5개 기준 중 3개 이상, 기존 3개 기준 중 2개 이상이 지지해야 한다. 다른 사람의 기준 하나라도 경계를 넘으면 보류한다. [OpenCV SFace 예제의 1대1 코사인 값 0.363](https://docs.opencv.org/4.13.0/d0/dd4/tutorial_dnn_face.html)과 추가 여유 0.05는 실험값이다. 실제 1대다 운용점은 등록 인원과 기기별 독립 평가가 필요하다.
5. [anti-spoof-mn3](https://raw.githubusercontent.com/openvinotoolkit/open_model_zoo/master/models/public/anti-spoof-mn3/README.md)는 128×128 RGB 원본 영역에서 참고 점수를 계산한다. 어느 한 장이라도 0.9 미만이면 `passive_risk`, 모두 높아도 `independent_pad_required`로 보류한다. 이동하는 정지 사진도 높은 점수를 낼 수 있다.

## 준비와 Mac 측정

Apple Silicon Mac, Xcode, Python 3.11 이상에서 저장소 루트 기준으로 실행한다. `prepare.py`가 [Lab의 고정 모델 정보](../../ipad/Lab/prepare.py)를 공유하고 파일별 SHA-256을 확인한다. 네트워크는 최초 공개 모델·런타임 다운로드에만 필요하다. 기존 ONNX Runtime 1.31.1 NuGet 파일이 있으면 `FP_LAB_ORT_ARCHIVE`를 해당 경로로 지정한다.

```bash
set -euo pipefail
umask 077
python3 evaluation/range/prepare.py
base="$PWD/.local/range"
out="$base/mac-results"
mkdir -p "$out"
bash evaluation/range/apple.sh 60 > "$base/apple.csv"
bash evaluation/range/build-mac.sh
"$base/compare" "$base/assets" 1 checks
"$base/compare" "$base/assets" 60 standard > "$out/frames.csv"
"$base/compare" "$base/assets" 60 controls > "$out/controls.csv"
"$base/compare" "$base/assets" 60 ablation > "$out/ablation.csv"
"$base/compare" "$base/assets" 30 stream > "$out/stream.csv"
python3 evaluation/range_report.py --reference "$base/apple.csv" --run macos "$out" > "$base/mac.json"
python3 -m pytest -q evaluation
```

| 모드 | 처리할 입력 |
|---|---|
| `checks` | 영상 범위·메모리 길이, 방향, 화질, 5단계 등록, 중복·다중·불확실성 거절 |
| `standard` | 1080p 7가지, 720p 5가지 얼굴 폭에서 총 720장 |
| `controls` | 55px와 132px에서 흐림, 과소 노출, 잘림, 가림, 여러 얼굴 등 1,080장 |
| `ablation` | 임베딩 계산을 끄고 같은 입력과 품질 조건에서 원본 영역 재검출 효과만 비교하는 660쌍 |
| `stream` | 처리 방식 2개 × 얼굴 폭 5개 × 30회와 대조 120회. 실제 단조 시계로 60Hz 공급 시점을 모사하고 2초 안에 끝낸다. |

집계기는 중복·누락·비정상 값·대조군 후보 반환을 검사한다. `ablation.csv`가 있으면 재검출 비교도 검증한다. 다른 빌드와 합치지 않도록 시험별 폴더를 구분한다. 실시간 시험은 첫 유효 입력 처리부터 후보 반환까지와 첫 입력부터의 전체 시간을 구분한다. 처리 중 놓친 시점의 영상을 뒤늦게 처리하지 않는다.

## iOS 카메라 정렬 변경의 Mac 비교

앞의 준비를 마친 뒤 같은 원본 픽셀로 변경 전후 23조건을 비교할 수 있다. 일반 `apple.sh` 출력과 별도 파일을 쓴다. `detail`은 기존 Vision 반전 복구 경로와 원본 재검출·방향별 화질 검사를 적용한 경로를 번갈아 실행한다. SFace 추출 직후 결과를 집계하며 카메라·깊이·출석 기능은 실행하지 않는다. [기록된 결과와 한계](../../docs/results/camera-179.md)를 함께 확인한다.

```bash
set -euo pipefail
umask 077
out="$PWD/.local/range/mac-results"
mkdir -p "$out"
bash evaluation/range/apple.sh 180 detail > "$out/paired.csv"
python3 evaluation/range_report.py --detail "$out/paired.csv" --trials 180 > "$out/paired.json"
```

## Android arm64 및 x86_64

NDK r28c의 루트를 `ANDROID_NDK_ROOT`에 설정하고 `adb`로 확인한 시험용 단말 하나의 일련번호를 `SERIAL`에 지정한다. 아래 예시는 arm64-v8a용이다. x86_64에서는 `abi`만 바꾼다. APK를 설치하지 않고 디버그 셸의 임시 폴더에서 실행한다.

```bash
set -euo pipefail
abi=arm64-v8a
bash evaluation/range/cross.sh android "$abi"
base="$PWD/.local/range"
out="$base/android-results"
mkdir -p "$out"
remote=$(adb -s "$SERIAL" shell 'umask 077 && mktemp -d /data/local/tmp/mvpass.XXXXXXXX' | tr -d '\r')
[[ "$remote" =~ ^/data/local/tmp/mvpass\.[A-Za-z0-9]+$ ]]
adb -s "$SERIAL" push "$base/compare-$abi" "$base/jni/$abi/libonnxruntime.so" "$base/assets" "$remote/"
adb -s "$SERIAL" shell "chmod 700 $remote/compare-$abi"
run_rgb_trial() {
    adb -s "$SERIAL" shell "cd $remote && LD_LIBRARY_PATH=. ./compare-$abi assets $1 $2"
}
run_rgb_trial 1 checks
run_rgb_trial 60 standard > "$out/frames.csv"
run_rgb_trial 60 controls > "$out/controls.csv"
run_rgb_trial 60 ablation > "$out/ablation.csv"
run_rgb_trial 30 stream > "$out/stream.csv"
python3 evaluation/range_report.py --run android_emulator "$out" > "$base/android.json"
```

실제 Android 기기의 경우에만 집계의 플랫폼을 `android`로 지정한다. 측정 후 생성한 임시 폴더의 비교 명령, 라이브러리, 예시와 시험용 모델을 정리한다. Android 앱 자체의 기기 진단은 별도다. 관리자 메뉴에는 Camera2 센서 콜백과 ML Kit 분석 완료 속도, 실제 해상도가 표시된다. 디버그 빌드의 승인된 시험 기관에서 한 명이 동의한 시험에만 화소 진단을 사용한다. 최근 연속 3~31장의 얼굴 폭과 양눈 간격 중앙값은 30초 안에 생체 등록 권한을 확인한 관리자 화면에서 한 번만 읽을 수 있다. 부족한 눈 표본은 미측정으로 둔다. 앱을 떠나거나 연결이 바뀌면 해당 진단을 비운다. 기존 앱에서의 실제 출석·등록 절차와 구분해 작업한다.

## Windows x64

macOS에서 `MINGW_CXX`를 llvm-mingw의 `x86_64-w64-mingw32-clang++`로 설정한 뒤 `bash evaluation/range/cross.sh windows`를 실행한다. `.local/range/win-x64`와 `.local/range/assets`를 승인한 Windows 내부 시험 폴더 바로 아래에 둔다. Windows PowerShell에서 다음과 같이 실행한다.

```powershell
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Path .\results -Force | Out-Null
function Invoke-LocalRgbTrial([int]$Count, [string]$Mode, [string]$File) {
    & .\win-x64\compare.exe .\assets $Count $Mode | Out-File -Encoding utf8 ".\results\$File"
    if ($LASTEXITCODE -ne 0) { throw "시험 중단 $Mode" }
}
Invoke-LocalRgbTrial 1 checks checks.txt
Invoke-LocalRgbTrial 60 standard frames.csv
Invoke-LocalRgbTrial 60 controls controls.csv
Invoke-LocalRgbTrial 60 ablation ablation.csv
Invoke-LocalRgbTrial 30 stream stream.csv
```

결과 폴더를 저장소의 `.local/range/win-results`로 복사한 뒤 `python3 evaluation/range_report.py --run windows .local/range/win-results`를 실행한다. 기존 Windows 키오스크의 얼굴 인증 지원 여부와 별도의 측정 실행 파일이다.

## iPhone·iPad 무촬영 비교

1. 준비를 마친 트리에서 `python3 ipad/Lab/prepare.py`와 `python3 evaluation/device/prepare.py after --range`를 실행한다. 이 명령은 Git에서 제외된 측정 프로젝트만 다시 만든다. 기존 현장 측정과 같은 프로젝트 경로를 쓰므로 한 번에 한 종류씩 빌드한다.
2. `ipad/FacePassBench.xcodeproj`에서 FacePassLab 스킴의 Release 설정과 별도 번들 ID `studio.efface.facepass.range`를 확인한다. 허용된 개발 기기에 서명해 설치한 후 앱을 열어 둔다. 기존 운영 앱을 덮어쓰지 않는다.
3. 기존 검출 경로, 원본 화소 재검출, 조명·흔들림·가림 대조, 60Hz 입력 모의 시험을 실행한다. 각 결과를 각각 `fixture-range-reference.json`, `fixture-range-frames.json`, `fixture-range-controls.json`, `fixture-range-stream.json`으로 내보낸다. 비정상 발열, 백그라운드 진입, 중단 시 해당 회차 결과를 저장하지 않는다. 앱은 별도 장면 품질 비교인 `ablation`을 수행하지 않는다.
4. 네 파일을 같은 폴더에 두고 `python3 evaluation/range_report.py --ios-export "$out"`을 실행한다. 기기 종류, 모델 및 OS가 다르면 거절한다. 동일한 기기에서 측정했는지는 시험자가 확인한다. 시뮬레이터는 별도로 표시한다. 개발 기기의 보호된 임시 파일을 복사할 때는 [복사 절차](../device/README.md)의 번들 ID를 `studio.efface.facepass.range`, 파일명을 각각 `range-reference`, `range-frames`, `range-controls`, `range-stream`으로 지정한다.
5. 실제 현장에선 별도 동의와 운영 기록에서 분리된 [현장 측정 앱](../device/README.md)을 사용한다. 이 앱은 기존 TrueDepth 경로를 측정한다. 새 RGB 후보를 실사용자 인증에 사용하지 않는다.
