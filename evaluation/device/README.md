# 얼굴 등록과 식별의 전후 시험

일반 카메라의 특징점 검출 비교와 재현 절차는 [Apple Vision과 MediaPipe](../../docs/results/landmark-437.md), [Android ML Kit와 MediaPipe](../../docs/results/landmark-439.md)에 정리했다. 특징 추출 수와 실제 사용자 인증 성공률은 별도로 측정한다.

[단일 프레임 측정](../../docs/results/identity-164.md) · [연속 판정 측정 · 4:3](../../docs/results/sequence-168.md) · [1080p](../../docs/results/sequence-186.md) · [93px 시험](../../docs/results/sequence-200.md) · [iPhone 출석 시험 앱](../../ipad/Pilot/README.md) · [독립 평가와 임계값 보정](../README.md)

측정용 앱은 기관 정보, 출석 API와 운영 명단에 연결하지 않는다. 카메라 없는 예시 이미지 측정과 참여자 동의가 필요한 현장 시험은 각각 다른 번들 ID를 쓴다. 두 앱 모두 서명된 상용 출입 제어기에는 설치하지 않는다.

## 재현 환경

macOS에서 Python 3.12 이상, Xcode, C++17과 Swift 컴파일러를 사용한다. 현재 저장소 루트에서 실행한다. 아래 예는 Git이 추적하는 코드와 해시를 확인한 시험 모델만 사용한다.

```bash
set -euo pipefail
umask 077
out=$(mktemp -d)
mkdir -p "$out/base/.local"
git archive 03b0720 ipad | tar -x -C "$out/base"
python3 ipad/Lab/prepare.py
ln -s "$PWD/.local/lab" "$out/base/.local/lab"
```

변경 후 측정은 이 PR의 코드에서 실행했다. 추후 다른 변경과 섞이지 않도록 비교할 때는 같은 커밋의 앱 코드와 평가 도구를 함께 사용한다.

## 1. 카메라 없이 측정

`Bench.swift`는 공개 소개 페이지의 예시 이미지 한 장을 이용한다. 이미지 폭과 사람 간의 실제 거리 환산은 불가능하다. 원본과 좌우를 뒤집은 장면을 7개 크기, 각 30개 위치로 렌더링한다. 1회당 420프레임이며 준비 구간은 제외한다. 새로 촬영한 사람이 420명이라는 뜻은 아니다. 카메라 권한이 없고 얼굴 사진과 임베딩을 결과로 내보내지 않는다.

Mac에서 실행할 때 `ORT_LIB`는 `ipad/Lab/prepare.py`의 해시와 일치하는 Microsoft.ML.OnnxRuntime 1.31.1 패키지에서 추출한 `runtimes/osx-arm64/native` 경로로 지정한다. 스크립트는 임시 폴더에서만 컴파일한다.

```bash
for n in 1 2 3; do
  order="before after"
  if [ "$n" = 2 ]; then order="after before"; fi
  for variant in $order; do
    root=$PWD
    if [ "$variant" = before ]; then root="$out/base"; fi
    bash evaluation/device/mac.sh "$root" "$variant" "$ORT_LIB" > "$out/$variant-$n.json"
  done
done
python3 evaluation/capture_report.py --before "$out"/before-[123].json --after "$out"/after-[123].json
```

iPhone에서는 아래 명령으로 임시 프로젝트를 생성한다. 생성할 때마다 같은 경로의 측정용 프로젝트만 교체한다. Xcode에서 `FacePassLab` 스킴과 Release 구성을 선택해 등록된 개발 기기에서 실행한다. 일반 Lab·MovePass의 앱 식별자를 사용하지 않는다.

```bash
python3 evaluation/device/prepare.py before --source "$out/base"
# "$out/base/ipad/FacePassBench.xcodeproj"에서 변경 전 실행
python3 evaluation/device/prepare.py after
# ipad/FacePassBench.xcodeproj에서 변경 후 실행
```

### iPhone에서 결과 저장

1. 전후 측정 앱은 `studio.efface.facepass.benchmark`를 함께 사용한다. **변경 전**을 먼저 설치한다. 상단의 버전과 카메라가 꺼져 있다는 안내를 확인한다. 실측 중 기기를 전원에 연결하고 화면을 켠 채 유지한다.
2. 시작하면 **단일 프레임** 420장을 측정한다. 완료된 항목의 **결과 내보내기**로 기기 안에 `fixture-before.json`을 저장한다. **연속 판정 1차**에서 짝수 위치, **연속 판정 2차**에서 홀수 위치를 측정한다. 각 90회와 대조 8회이고 준비용 2회는 제외한다. 각각 `fixture-before-even.json`, `fixture-before-odd.json`으로 저장한다. 결과 파일에는 원본 사진이나 특징 벡터가 들어가지 않는다.
3. 앱을 교체하기 전에 세 파일을 확인한다. **변경 후**에서 동일한 방식으로 `after.json`, `after-even.json`, `after-odd.json`을 저장한다. 기기 모델, OS, 실행 순서와 발열 상태를 비교한다. 모델과 OS가 같더라도 같은 기기인지는 시험자가 확인해야 한다.
4. **측정 중단**, 앱 전환, 화면 잠금, 예시 사진 정렬 실패 또는 잘못된 대조 판정 시 해당 회차를 보관하지 않는다. 같은 회차의 재측정은 이전 임시 결과를 지운다. 시뮬레이터는 기능만 확인한다. 기준 사진에서 정상 특징을 얻지 못하면 해당 기기의 연속 판정 시간은 미측정으로 남긴다.
5. 화면의 P95는 그 회차에서 일치한 시도만 대상으로, 첫 유효 프레임의 처리 시작부터 판정까지 계산한다. 두 회차를 합칠 때는 원자료를 아래 명령으로 다시 집계한다. 두 P95의 평균을 쓰면 안 된다.

```bash
# 기기에서 내보낸 파일을 보관한 폴더를 out으로 지정한다.
python3 evaluation/capture_report.py --before "$out/fixture-before.json" --after "$out/fixture-after.json" > "$out/rgb.json"
python3 evaluation/sequence_report.py \
  --before "$out/fixture-before-even.json" "$out/fixture-before-odd.json" \
  --after "$out/fixture-after-even.json" "$out/fixture-after-odd.json" > "$out/sequences.json"
```

iOS 결과의 `runtime`에는 기기 종류, 모델 코드, OS 버전만 남긴다. 실행 환경이 다르거나 시뮬레이터·기기·Mac 결과가 섞이면 집계를 중단한다. 실행 환경 표시가 없는 이전 RGB 형식의 파일은 같은 형식끼리만 처리할 수 있으며 기기를 식별할 수 없다. 운영 회원의 현장 보고서에는 이 도구를 사용하지 않는다.

기기에서 직접 저장할 수 없을 때는 앱이 파일 보호를 적용한 임시 결과를 잠금 해제된 기기에서 복사한다. 예를 들어 아래의 `variant`에 `before`, `before-even` 등을 넣는다. Xcode 실행 인수 `--fixture-manual`로 자동 시작을 생략하거나 `--fixture-even`, `--fixture-odd`로 지정 회차를 먼저 측정할 수 있다.

```bash
xcrun devicectl device copy from --device "$DEVICE" \
  --domain-type appDataContainer --domain-identifier studio.efface.facepass.benchmark \
  --source "tmp/$variant.json" --destination "$out/fixture-$variant.json"
```

모델 자체는 고정 입력으로 워밍업 후 100회 실행한다. 검색은 합성 벡터 32명에 대해 세 번의 관측을 비교한다. 매번 20회 평균을 35개 기록한다. 따라서 검색 P95의 단위는 20회 묶음 평균이다. 입력 렌더링, 깊이 카메라와 프레임 간 대기, 출석 서버 응답은 예시 이미지 처리 시간에 포함하지 않는다. 시뮬레이터의 CPU 지정은 이 측정 앱에서만 적용된다.

### 시뮬레이터에서 기준 사진 확인

같은 예시 사진을 바꾸지 않고 서로 다른 Vision 요청과 처리기로 세 번 읽는다. 얼굴 한 개와 화면 안의 눈·코·입 좌표 다섯 개를 얻어야 한다. 세 번의 관측을 서로 짝지어 얼굴 중심, 얼굴 폭, 같은 특징점의 위치가 원본에서 1px 이내로 일치하는지 확인한다. 이 허용치는 **정지 사진을 반복해서 읽는 시뮬레이터**에만 쓴다. 실제 기기의 얼굴 품질, 일치, 입체감 판정에는 적용하지 않는다.

iPad 시뮬레이터(iOS 27.2)에서 같은 예시 사진을 여러 번 읽어 보니 특징점 위치가 불안정했다. 사전 검사가 없을 때는 420장 중 418장에서 다섯 점을 모두 받았으나 360장은 자세, 58장은 크기 검사에서 보류됐다. 이 환경에서는 기준 사진의 특징점이 재현되지 않아 추출률을 계산할 수 없다. 변경 후에는 단일 프레임과 연속 판정 모두 사전 검사에서 중단하고 이유를 표시한다. 해당 회차의 JSON은 저장하지 않는다. 실기기에서 다시 측정해 별도로 집계한다.

아래 명령으로 사진과 센서 없이 사전 검사만 확인할 수 있다.

```sh
checks=$(mktemp -d)
swiftc -O ipad/Sources/FacePassCore/Engine.swift evaluation/device/FixtureCheck.swift \
  evaluation/device/fixture-checks/main.swift -o "$checks/fixture"
"$checks/fixture"
```

### Mac과 iPhone의 연속 입력 시험

단일 프레임 성능과 별도로, 카메라 없이 연속 입력을 처리하는 데 걸리는 시간을 확인한다. 이 경로는 macOS 시험 실행 파일과 iOS 측정 앱에만 컴파일한다. 아래 Mac 재현 명령은 앞의 `out`, `ORT_LIB` 설정을 사용한다.

```bash
bash evaluation/device/mac.sh "$out/base" before "$ORT_LIB" even > "$out/before-even.json"
bash evaluation/device/mac.sh . after "$ORT_LIB" even > "$out/after-even.json"
bash evaluation/device/mac.sh . after "$ORT_LIB" odd > "$out/after-odd.json"
bash evaluation/device/mac.sh "$out/base" before "$ORT_LIB" odd > "$out/before-odd.json"
python3 evaluation/sequence_report.py \
  --before "$out/before-even.json" "$out/before-odd.json" \
  --after "$out/after-even.json" "$out/after-odd.json" > "$out/sequences.json"
```

Mac에서 세로형 1080p 영상을 비교할 때는 같은 명령에 `fhd`를 추가한다. 영상을 1,080 × 1,920, 가상 깊이를 360 × 640으로 맞추고 132픽셀을 추가해 버전별 240회와 대조군 16회를 측정한다. 한 가지 예시 이미지를 쓰고 분석 입력은 위와 동일하게 최대 초당 10회만 보낸다. 60fps 카메라의 실제 처리 속도나 2m 인증 성능은 이 시험으로 확인할 수 없다.

```bash
for pair in before-even after-even after-odd before-odd; do
  variant=${pair%-*}
  root=.
  if [ "$variant" = before ]; then root="$out/base"; fi
  bash evaluation/device/mac.sh "$root" "$variant" "$ORT_LIB" "${pair#*-}" fhd > "$out/fhd-$pair.json"
done
python3 evaluation/sequence_report.py \
  --before "$out/fhd-before-even.json" "$out/fhd-before-odd.json" \
  --after "$out/fhd-after-even.json" "$out/fhd-after-odd.json" > "$out/fhd-sequences.json"
```

- 기본 시험에서는 1,440 × 1,920 입력의 얼굴 폭을 92, 108, 160픽셀로 맞춘다. 각 크기에서 원본과 좌우 반전 각각 30개 위치를 사용한다. 한 시퀀스 안에서는 중심을 기준으로 좌우 6픽셀 이내에서 위치를 옮긴다. Mac에서는 변경 전후를 번갈아 실행하고 위치별로 한 번씩 대조한다. `smoke` 옵션의 예비 시험은 집계에 넣지 않는다.
- 같은 예시 사진에서 고정한 한 벡터를 버전별 등록 수만큼 복제하고, 나머지 31칸은 합성 단위벡터로 채운다. 실제 사용자 등록, 다양한 인물 간 비교, 거리나 각도별 식별 능력을 평가하지 않는다.
- 깊이 지도는 기본 480 × 640, 1080p 시험 360 × 640의 수치 모형이다. 원본 예시에서 얻은 좌표로 평면 또는 곡면을 미리 만든다. 처리 중 검출한 얼굴에 맞춰 깊이 값을 조정하지 않는다. 영상 처리, 깊이 검사, 연속 관측과 최종 비교에는 각 버전의 실제 코드를 사용한다.
- 각 실행의 준비용 두 시도와 영상 렌더링은 측정에서 제외한다. 각 프레임을 최소 100ms 간격으로 보내고 단조 시계로 경과 시간을 잰다. 시퀀스당 첫 2초에 최대 20개 프레임을 투입한다. 세 번째 유효 프레임에서 판정하면 그때까지의 시간만 집계하고 미완료 시도는 별도로 센다. 기기 열 상태는 각 실행 전후에 기록한다.
- `match_ms`는 처음으로 임베딩을 얻은 프레임의 처리 시작부터 일치 판정까지, `match_from_start_ms`는 첫 입력부터 같은 판정까지 걸린 실제 시간이다. `match_work_ms`는 입력을 기다린 시간을 빼고 모든 처리 구간을 합한 값이다. `paired`는 같은 크기·위치·반전에서 두 버전이 모두 일치한 경우만 비교한다. 센서 수집과 출석 서버의 응답은 포함하지 않는다.
- 대조 조건은 참조 제거, 같은 점수의 두 후보, 평면, 깊이 정보 누락이다. 매 실행마다 각 조건에 원본·반전 1건씩 넣는다. 잘못된 일치나 평면·깊이 누락 시 임베딩 추출, 입력 누락, 중복 위치, 버전 혼동이 있으면 비교를 중단한다. 실제 위조 공격이나 오인증률의 표본으로 사용할 수 없다.

## 2. 깊이 기하 회귀 시험

```bash
for variant in before after; do
  root=$PWD
  if [ "$variant" = before ]; then root="$out/base"; fi
  swiftc -O "$root/ipad/Sources/FacePassCore/Engine.swift" \
    "$root/ipad/Lab/TrialFlow.swift" "$root/ipad/Lab/TrialAttendance.swift" \
    evaluation/depth/main.swift -o "$out/depth-$variant"
  "$out/depth-$variant" > "$out/depth-$variant.json"
done
```

640픽셀, 수평 화각 74도, 눈 간격 63mm를 가정한 수치 모델이다. 잡음, 기울기, 12~30mm 높이의 곡면, 부분 픽셀 이동을 달리한다. 0.5·1·1.5·2m와 수평 방향 세 가지를 조합하고, 조합마다 60번 반복한다. 짧은 연속 입력에서 유효 깊이 증거 세 번을 얻었는지 센다. 이 값으로 기기의 실제 감지 거리, 피부·마스크·화면·인쇄물의 위조 거부율이나 본인 식별 성능을 추정할 수 없다.

## 3. 동의 기반 iPhone 현장 시험

```bash
python3 evaluation/device/prepare.py before --source "$out/base" --field
python3 evaluation/device/prepare.py after --field
```

각 프로젝트에서 `studio.efface.facepass.field` 개발 앱을 설치한다. 두 버전의 촬영과 판정은 해당 커밋의 TrialFlow, TrialAttendance, Engine, VisionFrame을 사용하고, 카메라 제어와 시계는 공통 시험 도구를 사용한다. 본인 확인용 운영 앱과 구분한다.

1. 시험 기기, OS, 앱과 모델 해시, 카메라 설치 높이·방향, 조도, 참여 순서와 독립적인 검증 집합을 기록한다. 시험 전 현장 담당자가 허용할 오인증 위험과 필요한 사람 수를 정한다. 원래 사용자의 출석 정보와 사진을 꺼내 쓰지 않는다.
2. 시험 목적과 기간에 동의한 참여자만 일련번호 순으로 등록한다. 같은 명단을 같은 순서로 두 빌드에서 각각 등록하고 새로운 관측으로 시험한다. 앱은 실제 이름이나 회원번호를 받지 않는다. 시작 후 명단은 고정된다.
3. 바닥에 표시한 50·100·150·200cm에서 정면, 왼쪽, 오른쪽, 위, 아래, 자연스럽게 걸어오는 조건을 구분한다. 측정 방향은 참여자의 시점이다. 관측 거리 중앙값은 센서가 코 위치에서 반환한 참고값이다. 실측 거리 표식을 대체하지 않는다.
4. 각 조건별로 독립적인 접근을 반복한다. 기본 제안은 각 조합에서 빌드당 30회 이상이다. 오인증률 입증에 충분한 횟수는 위험 목표와 표본 독립성에 따라 별도로 정한다. 밝은 환경·낮은 조도·역광·그림자·야외·안경·표정 조건도 같은 사람과 거리, 방향에서 교차한다. 실제 조도와 다른 복합 조건은 시험자가 별도 기록한다.
5. 미등록자, 동의를 받은 인쇄 사진·화면 사진·재생 영상, 여러 명 조건을 분리한다. 매 시도 전에 실제 정답을 지정한다. 3초 준비 뒤 최대 5초 동안 측정한다. 검출 실패나 시간 초과도 남긴다. 촬영이 불가능하면 모의 시험으로 이 숫자를 채우지 않는다.
6. 시리즈가 끝나면 **결과 내보내기**로 기기에서 직접 JSON을 저장한다. 화면을 벗어나면 촬영과 메모리 명단을 비우고, 앱이 살아 있는 동안 익명 집계만 내보낼 수 있다. 별도 명단과 이어 측정할 수 없다. 내보낸 후 초기화하고 파일은 접근 통제된 로컬 공간에만 보관한다. 파일 보호를 해제하거나 Git에 올리지 않는다.

```bash
python3 evaluation/field.py "$out/movepass-before.json" --after "$out/movepass-after.json" > "$out/comparison.json"
python3 -m pytest -q evaluation
```

- 시도 단위의 올바른 식별, 등록자 거부, 다른 등록자로 잘못 식별한 비율을 구분한다. 미등록자 수락은 별도로 계산한다. [NIST 1:N 식별 평가](https://pages.nist.gov/frvt/html/frvt1N.html)의 지표를 참고해 1:1 비교 결과와 구분한다.
- 인증 지연은 실제로 첫 임베딩을 추출한 프레임의 처리 시작부터 기기 내 판정 종료까지다. 검출을 기다린 시간과 전체 시도 시간, 정상 인증의 평균·P95 및 2초 이내 성공률을 구분한다. 시간 초과로 판정이 끝나지 않은 시도는 실패에 포함하고 완료된 판정 시간의 평균에서 제외한다.
- `capture`에는 동기화 콜백이 실제로 전달한 영상·깊이 프레임률과 분석 빈도, 각 스트림의 누락 수를 구분해 남긴다. 같은 시각을 중복 계산하지 않으며 간격 표본이 2개 미만이거나 구간이 150ms보다 짧으면 해당 속도는 비워 둔다. 설정한 최대 fps와 다를 수 있다.
- `by_resolution`은 영상과 깊이의 실제 해상도 조합별로 성공·보류, 프레임률, 지연을 나눈다. 예를 들어 세로 1080×1920 영상과 360×640 깊이의 키는 `1920x1080/640x360`이다. 영상을 기준으로 두 축을 함께 회전한다. 해상도 기록이 없는 이전 파일이나 받지 못한 영역은 `unknown`으로 남긴다. `no_frames`에는 입력이 전혀 없었던 시도도 포함한다.
- `same_video_resolution`과 `same_video_depth_pair`는 참여자·정답 유형·거리·방향·조명별 해상도 분포가 전후 같은지 표시한다. `false`면 센서 조건의 변화도 판정 결과에 영향을 줄 수 있다. 비교에 필요한 값이 하나라도 없으면 `null`이다. 같은 해상도라도 노출·화각·속도는 다를 수 있다. 1080p 영상에 대해 `capture.videoFPS`의 표본 수와 실측값을 확인한다. 60fps 설정만으로 실측 속도를 채우지 않는다.
- 한 얼굴의 프레임에서 가로 폭, 영상의 눈 간격, 같은 눈 위치를 깊이 지도 해상도로 옮긴 간격을 각각 원본 픽셀 단위의 시도별 중앙값으로 남긴다. 눈이 검출되지 않으면 해당 값은 비워 둔다. 0.5·1·1.5·2m에서 비교해 검출, 정렬, 깊이 중 어느 단계가 한계인지 확인한다. 과거 파일의 누락된 값은 0으로 채우지 않는다.
- 원본 영역 재검출 계측을 지원하는 빌드는 시도별 `capture.checks`에 정렬 복구·보류·충돌 건수와 깊이의 표본 부족·누락·평면·형식 오류·연속 확인 대기·불안정·통과 건수를 기록한다. `checks` 집계의 `n`은 해당 계측을 지원한 시도 수다. 깊이 통과는 중간 단계이며 최종 식별 성공과 구분한다. 지원하지 않는 이전 버전에서는 수치가 비어 있다.
- 대응하는 조건별 횟수가 다르면 비교를 거부한다. 같은 번호가 같은 사람인지, 시험 조건이 동일했는지는 시험자가 확인한다. 미관측 성능 수치는 `null`로 표시한다.
- 동일인 및 다른 사람의 점수는 0.001 단위 구간별 건수로만 집계한다. 각 쌍의 점수는 세 관측에 대해 등록 방향별 유사도의 중앙값을 구한 뒤 그중 가장 작은 값으로 정한다. 동점은 한 묶음으로 이동하며 ROC의 열은 경계값, 오수락률, 정수락률 순이다. EER은 인접 지점 사이를 선형 보간한다. 이 결과에는 단일 후보 조건과 후보 간 차이, 비교 전 탈락이 반영되지 않는다.
- 보정용과 최종 평가용 참여자를 분리한다. 운영 인증에 필요한 실제 모델·거리·장치별 검증과 별도의 [위조 제시 탐지 평가](https://pages.nist.gov/frvt/html/frvt_pad.html)를 거치기 전까지 출입 허가에는 연결하지 않는다.

## 4. 얼굴 폭 93px와 그 주변을 비교하는 방법

[작은 얼굴의 연속 판정 결과](../../docs/results/sequence-200.md)를 재현할 때는 이 절에서 지정한 변경 전 버전을 쓴다. 이 버전과 변경 후 버전은 모두 5방향으로 등록하고 3개의 특징값으로 대조한다. `--small`과 `small`은 이 조합 전용이다. 위의 3방향 등록 버전과 섞지 않는다. 기기에서 실제로 거리를 재는 시험은 아래 **현장 시험**에 별도로 설명했다.

### 연속 입력

`ORT_LIB`와 모델을 위의 재현 환경대로 준비하고 저장소 루트에서 Bash로 실행한다.

```bash
set -euo pipefail
umask 077
trial=$(mktemp -d)
mkdir -p "$trial/base/.local"
git archive 26ddb9764 ipad | tar -x -C "$trial/base"
ln -s "$PWD/.local/lab" "$trial/base/.local/lab"
for pair in before-even after-even after-odd before-odd; do
  version=${pair%-*}
  source_dir=$PWD
  if [ "$version" = before ]; then source_dir="$trial/base"; fi
  bash evaluation/device/mac.sh "$source_dir" "$version" "$ORT_LIB" "${pair#*-}" small > "$trial/$pair.json"
done
python3 evaluation/sequence_report.py \
  --before "$trial"/before-{even,odd}.json \
  --after "$trial"/after-{even,odd}.json > "$trial/sequence-200.json"
```

- iOS에서 같은 입력을 쓰려면 `python3 evaluation/device/prepare.py before --source "$trial/base" --small`과 `python3 evaluation/device/prepare.py after --small`로 각 프로젝트를 만든다. 같은 기기에서 **연속 판정 1차**, **연속 판정 2차**를 수행한다. 각 회차의 대상은 210개, 대조는 22개다. 기기와 OS가 다른 기록, 시뮬레이터와 실제 기기의 기록, iOS와 Mac 기록은 서로 섞지 않는다.
- `by_width`는 원본 예시의 얼굴을 지정한 폭으로 그린 경우를 모았다. `max_93_pairs`는 같은 위치와 반전 상태에서 두 버전 모두 폭이 측정됐고 단 한 번도 93px를 초과하지 않은 경우다. 판정 미완료도 집계한다. 폭이 측정되지 않은 경우는 이 하위 집계에 넣을 수 없으므로 전체 시도 수를 함께 본다.
- `match_ms`는 추출에 처음 성공한 입력의 처리 시작부터 최종 일치까지의 경과 시간이다. `match_from_start_ms`는 첫 입력 시점부터 계산한다. 두 시간 모두 일치한 경우에만 측정하고, 2초 안의 일치 횟수는 전체 시도와 비교한다. 유효 프레임 3개, 판정이 끝나지 않은 경우의 시간, 최대·누적 얼굴 폭과 영상 크기의 일관성을 검사한다.

### 깊이 지도 대조

```bash
for version in before after; do
  source_dir=$PWD
  if [ "$version" = before ]; then source_dir="$trial/base"; fi
  for series in grid narrow; do
    main=evaluation/depth/main.swift
    if [ "$series" = narrow ]; then main=evaluation/depth/narrow/main.swift; fi
    binary="$trial/$series-$version"
    swiftc -O "$source_dir/ipad/Sources/FacePassCore/Engine.swift" \
      "$source_dir/ipad/Lab/TrialFlow.swift" "$source_dir/ipad/Lab/TrialAttendance.swift" \
      "$main" -o "$binary"
    "$binary" > "$binary.json"
    if [ "$series" = narrow ]; then "$binary" --alternate > "$binary-alt.json"; fi
  done
done
python3 evaluation/depth_report.py "$trial" > "$trial/depth-200.json"
```

거리별 수치 모형인 `grid`는 단일 지도와 기존 깊이 추적을 확인한다. `narrow`는 작은 얼굴에 대응하는 깊이 좌표를 연속으로 주고 출석 판정 경로를 확인한다. 두 버전의 각 시도에 같은 난수열을 할당해 직전 판정이 끝난 시점에 따라 다음 시험의 잡음이 달라지지 않게 했다. `--alternate`는 이동 방향, 표본의 위상, 눈 간격, 기울어진 단면 방향과 굴곡을 바꾼 별도 조건이다. 특징 비교에는 고정 벡터를 쓰므로 실제 본인 식별의 정확도 지표로 쓸 수 없다.

### 현장 시험

```bash
python3 evaluation/device/prepare.py before --source "$trial/base" --small --field
python3 evaluation/device/prepare.py after --small --field
```

카메라를 쓰는 기기 내 시험은 위의 3절과 동일한 동의·등록·촬영·삭제 절차로 수행한다. 두 앱에서 각각 **5방향 · 93px** 표기를 확인한다. 동일한 참여자, 거리, 자세, 조명과 기기로 반복 측정하고 화면의 최대 폭을 확인한다. 픽셀 수에 맞추려고 측정 도중 거리를 좁히지 않는다. 걸어오는 경우는 별도 이동 조건으로 표시한다.

`field.py`는 이 두 파일의 `five-view-small-v1` 표시를 확인하고 다른 방식의 등록 시험과 비교하지 않는다. `by_max_face_pixels`는 관측된 최대 폭을 0.1px 단위로 올림해 93 이하, 93 초과~96 이하, 96 초과~108 이하, 108 초과~132 이하, 132 초과로 한 번씩만 분류한다. 여러 얼굴, 미검출, 과거 파일 등에서 최대 폭을 알 수 없으면 `unknown`으로 둔다. `max93_by_pose`는 93 이하인 등록자의 자세별 성적이다. 최종 3장만의 최대 폭은 `decisionMaxFacePixels`로 따로 기록한다. `tar_within_2s`와 `tar_from_start_within_2s`는 각각 첫 유효 입력과 카메라 측정 시작을 기준으로 집계하며 `correct_from_face_ms`는 처음 얼굴을 관측한 시점부터 일치까지 걸린 시간이다.
