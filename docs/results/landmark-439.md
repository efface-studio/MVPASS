# 일반 카메라 Android 키오스크의 얼굴 특징점과 대조 시험

2026년 12월 29일 한국 시간 · Android 0.6.5 빌드 18 · [장면별 집계](landmark-439.csv) · [iPhone과 iPad의 독립 비교](landmark-437.md)

## 선택

Android에서는 ML Kit로 전체 화면에서 앞사람을 찾고 해당 영역에만 [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker)를 적용한다. ML Kit의 눈·코·입 좌표에 MediaPipe의 눈꺼풀, 입술, 콧등, 회전 측정을 더해 자세 안내와 동작 검사를 한다. 좌표가 서로 맞지 않거나 앞사람을 구분하기 어려우면 어떤 사람도 승인하지 않는다. 적용 범위는 온라인 시험 출석이다. 물리적 출입 통제에는 사용하지 않는다.

- 전체 화면 MediaPipe는 작은 얼굴에 불리했고, ML Kit의 기본 특징점만으로는 현재 시험에서 요구하는 눈꺼풀과 콧등 움직임을 확인할 수 없다. Face Landmarker 단독으로 신원을 판정하지 않는다.
- 원본 1080p 또는 약 5MP YUV 영상에서 위치 탐색용 명암 영상만 줄인다. 얼굴 정렬, SFace, MiniFASNet은 원본을 사용한다. 카메라가 기록한 각도대로 좌표를 되돌린다. 미리보기 표시는 전면 카메라의 반전과 잘림을 반영한다.
- 한 번에 한 프레임만 분석하고 대기 프레임은 가장 최근 한 장만 유지한다. 처리 지연, 절전, 발열과 빈 화면에서는 분석 빈도를 내린다. 지나치게 뜨거우면 얼굴 시험을 중단한다.
- 일반 APK 0.6.4에는 시험 모델과 MediaPipe, ONNX Runtime을 넣지 않는다. 시험 APK는 운영자가 승인한 기기에서만 시험 기능을 열고 일반 설치 파일로의 자동 교체를 막는다. 환영 화면 설정 동기화는 유지한다.

## 비교 방법

Apple M2 Pro에서 Android 15(API 35) arm64 가상 기기를 사용했다. 가상 CPU 2개, RAM 설정 2,048MiB(게스트 MemTotal 2,532,240KiB), 해상도 1200×1920이다. 실물 Galaxy Tab A9+에 대한 수치로 환산할 수 없다.

- 동일한 공개·시연 이미지 두 장의 노출과 위치를 바꿔 가로 및 세로 FHD, 1280×720, 2592×1944를 구성했다. 목표 얼굴 폭은 처음 검출한 사각형 기준이다. 다인 장면은 첫 번째 이미지를 다른 위치에 복제했다. 12장면, 장면당 60프레임씩 방법별 720프레임이다.
- `MLKIT`은 기존 ML Kit 검출과 다섯 점, `FULL`은 전체 화면 MediaPipe 영상 모드, `CROP`은 ML Kit와 256×256 영역 MediaPipe 결합이다. 검출 이후 같은 입력 품질 검사와 SFace int8, MiniFASNet을 적용했다. 이전 앱의 실사용 인증을 재현한 시험이 아니다.
- `SENSOR`와 `REDUCED`는 동일 입력을 NV21로 만들어 결합 방식의 위치 탐색 해상도만 비교했다. 비트맵 계열과 카메라 입력 계열의 절대 속도는 직접 비교하지 않는다.
- `selected`는 앞사람을 정한 횟수, `multi_detected`는 여러 얼굴을 찾은 횟수, `features`는 특징 벡터를 만든 횟수다. `similar_to_first`는 각 장면의 첫 추출 결과와 대조 기준을 넘긴 수이며 첫 결과도 포함한다. `front_candidates`는 결합 방식에서만 정면 준비 자세를 센다. `rejected`는 후보 처리 중 품질 등으로 보류한 수다.
- 시간은 첫 프레임을 제외해 위치 탐색부터 프레임 처리가 끝날 때까지 측정했다. 얼굴을 놓친 경우 뒤 단계를 실행하지 않으며 그 짧은 시간도 평균에 포함한다. 영상 합성·입력 변환, 사용자 동작 대기, 명단 수신과 출석 응답은 포함하지 않았다.

## 관측 결과와 적용 근거

### 전체 영상에서 찾기와 얼굴 영역에서 찾기

첫 세 방법은 동일한 비트맵 720장을 한 번씩 처리했다. 아래 값은 특징 벡터가 만들어진 프레임 수다. 검출률이나 출석 성공률과는 구분한다.

| 입력 | ML Kit 다섯 점 | 전체 화면 MediaPipe | ML Kit + 영역 MediaPipe |
|---|---:|---:|---:|
| 93px, 1920×1080 | 120/120 | 0/120 | 112/120 |
| 132px, 세 해상도 | 360/360 | 0/360 | 360/360 |
| 510px, 1920×1080 | 113/120 | 71/120 | 113/120 |
| 서로 다른 크기의 세 얼굴 | 60/60 | 0/60 | 60/60 |
| 크기가 같은 두 얼굴 | 0/60 | 0/60 | 0/60 |

93px에서 ML Kit 기본 방식은 평균 143.96ms, 결합 방식은 154.34ms였다. 전체 화면 MediaPipe는 평균 4.16ms였으나 120장 모두 대조에 쓸 수 없었다. 132px에서도 대상을 선택한 1장마저 특징을 추출하지 못했다. 전체 화면 방식은 동일 크기 두 명을 구분해 거부했다고 볼 수도 없다. 두 얼굴을 검출하지 못했다.

결합 방식은 93px의 두 예시 중 한 예시에서 8장을 추가로 보류했다. 느려지고 보류가 늘어나는 비용이 있지만 눈꺼풀·입술과 콧등의 움직임을 함께 검사할 수 있어 일반 카메라 시험에 채택했다. ML Kit만으로 신원을 승인하는 우회 경로는 두지 않았다.

### 실제 카메라와 같은 YUV 입력에서의 비용

같은 결합 방식에서 탐색 해상도만 변경했다. 프레임당 평균과 장면별 P95 범위의 단위는 ms다. 범위는 장면별 백분위수의 최솟값과 최댓값이다.

| 입력 | 원본 탐색, 특징 수 | 960px 탐색, 특징 수 | 평균 변화 | P95 범위 변화 |
|---|---:|---:|---:|---:|
| 93px, 1920×1080 | 110/120 | 106/120 | 115.25 → 58.40 | 122.05–123.78 → 62.22–68.18 |
| 132px, 세 해상도 | 360/360 | 359/360 | 140.76 → 60.60 | 76.11–246.23 → 61.34–67.44 |
| 위 중 2592×1944 | 120/120 | 120/120 | 235.15 → 63.75 | 241.77–246.23 → 66.84–67.44 |
| 510px, 1920×1080 | 113/120 | 120/120 | 118.42 → 59.43 | 123.34–125.98 → 63.28–64.26 |

- 93px 조건에서 평균 처리 시간은 49.3%, 약 5MP 조건에서는 72.9% 줄었다. 긴 변 1280px도 추가 비교했으나 93px에서 104/120장, 평균 72.30ms여서 선택하지 않았다. 눈 사이 거리 등의 품질 하한은 유지했다.
- 다른 크기 3명은 60/60장에서 앞에 배치한 가장 큰 얼굴의 위치를 골랐다. 같은 크기 2명은 60/60장에서 두 얼굴을 감지하고 모두 보류했다. 인물별 실제 거리를 측정한 결과가 아니다.
- 별도 CameraX 전면 카메라 시험에서 미리보기와 분석을 동시에 바인딩하고 1920×1080, 회전 270° 입력 20프레임을 받았다. 시험 패턴에서 인증은 없었다.

### 반복 방문과 메모리

독립 프로세스에서 매번 같은 1080p 영상을 4프레임씩 처리하고 촬영 세션을 닫았다. 첫 프레임은 세션 초기화 비용을 포함한다.

| 운영 방식 | 1회 → 12회 네이티브 할당량(KiB) | 1회 → 12회 PSS(KiB) | 첫 프레임(ms) | 2~12회 첫 프레임 중앙값(ms) |
|---|---:|---:|---:|---:|
| 방문마다 검출기 생성·해제 | 43,959 → 224,041 | 176,510 → 356,536 | 831 | 252 |
| 키오스크 작업 스레드에서 검출기 재사용 | 43,982 → 35,882 | 176,605 → 172,170 | 415 | 208 |

모델을 하나씩 따로 열고 닫은 추가 진단에서 ML Kit 검출기만 6회 동안 27,104KiB에서 93,091KiB까지 증가했다. 한 액티비티에서 추적 기능을 끈 검출기를 공유한다. 카메라 원본, 동작 검증, 임시 특징과 명단은 방문마다 분리한다. 재측정에서 처음 세 번과 마지막 세 번의 평균 네이티브 할당량 차이가 32MiB 이상 증가하면 테스트가 실패한다. 이 짧은 시험으로 하루 연속 운전의 메모리 상한을 보증할 수는 없다.

### 정면 준비, 얼굴 방향과 중단 후 복귀

- 시연 영상 3편의 1,203프레임 중 얼굴을 찾은 프레임은 241장, 세부 특징점은 231장, 특징 추출은 230장이었다. 화면에 인물이 없거나 키오스크가 표시되는 구간을 포함했다. 입꼬리만으로 상하 각도를 판단할 때의 정면 준비 후보는 각각 11·13·4장이었다. ML Kit와 MediaPipe의 회전값 및 입술 중심이 함께 일치하는지 확인하는 조건을 추가한 뒤 59·81·61장으로 늘었다. 같은 영상에서 측정한 자세 후보 수 28 → 201이며 고유 인원 수와 무관하다.
- 실제 진행률 확인을 위해 각 영상에서 여섯 프레임 간격으로 최초에 단독 검출된 한 장과 기존 비교 이미지 2장을 사용했다. 같은 사진의 위치와 노출만 바꿔 각 20프레임씩 입력했다. FHD에서 93·132·510px, 2592×1944에서 132px로 총 20가지 조합이다. 정면에 입을 다문 두 입력은 8/8조합 모두 첫 입력에서 진행률이 올랐고 세 번째 프레임에서 무작위 동작을 요청했다. 옆을 보는 두 입력과 입을 벌린 입력은 12/12조합에서 준비를 보류했다. 20조합 모두 등록은 완료되지 않았다. 입력 간격 100ms는 가상 시각이다.
- 좌우 반전 전후 공개 입력 2쌍에서 ML Kit와 MediaPipe의 회전 방향이 4/4 일치했다. 별도 기하 시험에서 거리 5개, 기울기 3개, 좌우 2개 조합의 3차원 형태 30건과 평면 120건을 비교했다. 기하 시험의 거리 변수는 실측 거리와 무관하다.
- 단위 테스트는 42·67·100·134·200·300ms 간격마다 등록과 대조 각각 20회씩 모의 동작을 입력했다. 240회 모두 해당 동작을 거쳐 다음 단계로 넘어갔다. 520ms를 초과하는 유효 프레임 공백과 복수 대상 혼선에서는 동작을 다시 요청한다. 같은 등록 세션에서 이미 통과한 방향은 남기고 처음 촬영한 사람과 대조한다.

### 본인 대조와 위변조 검사

- 일반 RGB 카메라에는 물리 깊이 센서가 없다. 무작위 방향 전환과 표정 동작, 눈과 입을 기준으로 평면 움직임을 보정한 뒤 코의 상대적인 움직임, 여러 프레임의 MiniFASNet 결과를 결합했다. 센서의 절대 거리, 별도 단안 깊이 지도 또는 하드웨어 기반 보증은 제공하지 않는다.
- 세 번의 서로 다른 대조 프레임에서 모두 같은 후보가 다각도 과반 기준을 충족해야 한다. SFace 코사인 기준 0.363과 차순위 격차 0.05를 유지했다. 등록 중 일부 특징이 다른 사람과 겹쳐도 단 한 프레임으로 중복 등록을 확정하지 않는다.
- 같은 공개 입력 5장을 macOS의 Apple Vision 기반 정렬과 Android의 결합 방식으로 처리한 뒤 SFace 벡터를 대조했다. 코사인은 0.9760, 0.9398, 0.9594, 0.9541, 0.9597이다. 같은 사진을 다른 방식으로 처리하는 호환성 검사이므로 각기 다른 카메라에서 등록·인증했다는 의미가 없다.
- 공개 예시 T1·F1·F2의 MiniFASNet 단일 프레임 점수는 0.9889·0.0025·0.0001이었다. 예시 영상마다 대조 가능한 같은 영상의 특징을 준비하고 96프레임씩 FHD에 넣었다. 등록 0/3회, 인증 0/3회 완료였다. 첫 두 영상은 동작 조건을 채우지 못했고 나머지 한 편은 위변조 검사에서 보류됐다. 물리적인 사진·휴대폰 디스플레이를 실제 렌즈로 본 시험은 아니다.

## 배포 한계와 현장 시험

현재 버전은 단말별 승인과 서버 시험 설정이 모두 필요한 온라인 키오스크 시험이다. 운영 권한과 회원 확인, 개인정보 및 생체정보 동의가 필요하다. 시험 명단은 최대 32명이다. 원본 사진·영상은 서버로 전송하지 않는다. 정식 출입통제 조건을 이 시험 결과로 완화해서는 안 된다.

- 미검증 항목에는 실제 Galaxy Tab A9+ 및 iPad 전면 카메라, 0.5·1·1.5·2m, 걷는 사람, 안경 착탈, 역광, 화면·인화물 재촬영, 장시간 발열·전력, 서로 다른 기기에서 촬영한 얼굴, 운영 서버를 통한 출석이 있다.
- 실기기 단계에서 동의한 참여자를 등록군과 미등록군으로 구분하고 첫 프레임부터 두 동작을 마칠 때까지의 시간과 판정·서버 응답 시간을 분리한다. 동일 기기와 교차 기기별로 등록 완료율, 실제 인증률, FAR·FRR·TAR, 미등록자 오수락, 재생 공격 수락률과 P95를 집계해야 한다. 위의 특징 수와 실행 시간으로 이를 추산할 수 없다.

## 재현 절차

JDK 17, Android SDK 35, Python 3.11 이상과 시험 전용 Android 15 arm64 에뮬레이터를 준비한다. `ANDROID_SERIAL`은 전면 카메라에 emulated를 사용한 전용 가상 기기 한 대를 가리켜야 한다. 테스트 APK 설치와 카메라 권한 부여는 이 가상 기기에서만 실행한다. 기존에 사용하는 기기를 선택하지 않는다.

```sh
set -eu
case "${ANDROID_SERIAL:-}" in emulator-[0-9]*) ;; *) exit 1 ;; esac
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
python3 android/prepare_pilot.py
python3 evaluation/device/android_replay.py
cd android
bash gradlew --no-daemon -PrgbPilot=true :app:testDebugUnitTest :app:testReleaseUnitTest :app:lintDebug :app:lintRelease :app:assembleDebug :app:assembleDebugAndroidTest :app:assembleRelease
bash gradlew --no-daemon :app:testDebugUnitTest :app:testReleaseUnitTest :app:lintDebug :app:lintRelease :app:assembleRelease
bash gradlew --no-daemon -PrgbPilot=true -I ../evaluation/device/android_smoke.gradle :app:assemblePilotCheck
pkg=studio.efface.facepass
dir=app/build/rgb/outputs/apk
adb install -r -t "$dir/pilotCheck/app-pilotCheck.apk"
adb shell am instrument -w -r "$pkg.rgbsmoke/$pkg.ModelSmoke"
adb install -r -t "$dir/debug/app-debug.apk"
adb install -r -t "$dir/androidTest/debug/app-debug-androidTest.apk"
adb shell pm grant "$pkg" android.permission.CAMERA
cd ..
runner="$pkg.test/androidx.test.runner.AndroidJUnitRunner"
adb shell am instrument -w -r -e emulated yes -e class "$pkg.TrialPreviewTest" "$runner"
adb shell am instrument -w -r -e class "$pkg.TrialNativeTest,$pkg.TrialStreamTest,$pkg.TrialTrajectoryTest" "$runner"
adb shell am instrument -w -r -e class "$pkg.TrialCompareTest#frontPreparation" "$runner"
measure=$(mktemp -d)
adb shell am instrument -w -r -e class "$pkg.TrialCompareTest#assess" "$runner" > "$measure/bitmap.log"
adb shell am instrument -w -r -e class "$pkg.TrialCompareTest#assess" -e limit 960 "$runner" > "$measure/yuv.log"
adb shell am instrument -w -r -e class "$pkg.TrialCompareTest#assess" -e limit 1280 -e span 93 "$runner" > "$measure/1280.log"
python3 evaluation/device/android_report.py "$measure/bitmap.log" "$measure/yuv.log" "$measure/report.csv"
```

코드 축소가 적용된 별도 `pilotCheck`에서는 `status=PASS`와 `INSTRUMENTATION_CODE: -1`을 확인한다. 나머지는 JUnit의 `OK`를 확인한다. 테스트 사진과 영상, 임시 통신 코드는 배포 APK에 들어가지 않는다.

Apple과의 대조는 macOS에서 iOS 시험 모델과 macOS용 ONNX Runtime 라이브러리를 준비한 뒤 같은 Android 시험 APK를 대상으로 `bash evaluation/device/rgb.sh <libonnxruntime.dylib가 있는 폴더> --android-pair`를 실행한다. 시험 입력의 SHA-256을 고정하고 특징값은 메모리와 파이프만 거친다. 최종 집계에 회원 식별자와 얼굴 벡터는 기록하지 않는다.
