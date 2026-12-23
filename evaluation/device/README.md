# 얼굴 등록과 식별의 전후 시험

[측정 보고서](../../docs/results/identity-164.md) · [iPhone 출석 시험 앱](../../ipad/Pilot/README.md) · [독립 평가와 임계값 보정](../README.md)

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
python3 evaluation/capture_report.py --before "$out"/before-*.json --after "$out"/after-*.json
```

iPhone에서는 아래 명령으로 임시 프로젝트를 생성한다. 생성할 때마다 같은 경로의 측정용 프로젝트만 교체한다. Xcode에서 `FacePassLab` 스킴과 Release 구성을 선택해 등록된 개발 기기에서 실행한다. 일반 Lab·MovePass의 앱 식별자를 사용하지 않는다.

```bash
python3 evaluation/device/prepare.py before --source "$out/base"
# "$out/base/ipad/FacePassBench.xcodeproj"에서 변경 전 실행
python3 evaluation/device/prepare.py after
# ipad/FacePassBench.xcodeproj에서 변경 후 실행
```

결과는 `studio.efface.facepass.benchmark` 앱의 임시 폴더에 iOS 파일 보호를 적용해 저장한다. 새로 실행하면 같은 버전의 결과가 교체되므로 완료 후 회차별로 보관한다. 페어링된 기기에서 다음과 같이 복사할 수 있다.

```bash
xcrun devicectl device copy from --device "$DEVICE" \
  --domain-type appDataContainer --domain-identifier studio.efface.facepass.benchmark \
  --source "tmp/$variant.json" --destination "$out/$variant-$n.json"
```

모델 자체는 고정 입력으로 워밍업 후 100회 실행한다. 검색은 합성 벡터 32명에 대해 세 번의 관측을 비교한다. 매번 20회 평균을 35개 기록한다. 따라서 검색 P95의 단위는 20회 묶음 평균이다. 입력 렌더링, 깊이 카메라와 프레임 간 대기, 출석 서버 응답은 예시 이미지 처리 시간에 포함하지 않는다. 시뮬레이터의 CPU 지정은 이 측정 앱에서만 적용된다.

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
- 대응하는 조건별 횟수가 다르면 비교를 거부한다. 같은 번호가 같은 사람인지, 시험 조건이 동일했는지는 시험자가 확인한다. 미관측 성능 수치는 `null`로 표시한다.
- 동일인 및 다른 사람의 점수는 0.001 단위 구간별 건수로만 집계한다. 각 쌍의 점수는 세 관측에 대해 등록 방향별 유사도의 중앙값을 구한 뒤 그중 가장 작은 값으로 정한다. 동점은 한 묶음으로 이동하며 ROC의 열은 경계값, 오수락률, 정수락률 순이다. EER은 인접 지점 사이를 선형 보간한다. 이 결과에는 단일 후보 조건과 후보 간 차이, 비교 전 탈락이 반영되지 않는다.
- 보정용과 최종 평가용 참여자를 분리한다. 운영 인증에 필요한 실제 모델·거리·장치별 검증과 별도의 [위조 제시 탐지 평가](https://pages.nist.gov/frvt/html/frvt_pad.html)를 거치기 전까지 출입 허가에는 연결하지 않는다.
