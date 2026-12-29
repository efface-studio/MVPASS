# Apple 합성 얼굴 대조와 등록 검산

이 폴더는 저장된 합성 입력을 읽는 macOS 실험 도구다. 카메라를 켜거나 회원 정보를 조회하거나 출석을 생성하지 않는다. 변경한 판정 로직은 시험용 실행 파일에서만 사용한다. 배포 앱의 승인 조건과 무작위 생체 동작은 유지한다.

[기본 준비](../README.md)에서 3D 재료와 `raster.dylib`, 표준 입력, SFace·표시 공격 탐지 모델, macOS ARM64 ONNX Runtime을 준비한다. 추가 자료와 명단은 [비교 시험](../COMPARE.md)을 따른다. 아래 명령은 저장소 루트의 Bash에서 이어 실행한다. `H`의 기존 자료를 그대로 유지하고 `work`만 매번 새로 만든다.

```bash
set -euC -o pipefail
umask 077
src=evaluation/heads
audit=$src/fusion
H="$PWD/.local/heads"
export PYTHONPATH="$PWD/$src:$PWD/$audit:$PWD/evaluation"
work=$(mktemp -d "$H/apple-check.XXXXXXXX")
python -m unittest discover -s "$audit" -p 'test*.py'
bash "$src/apple.sh" "$H" paired-check
bash "$src/apple.sh" "$H" supported-check
```

`--build-only`는 새 폴더에 실행 파일과 모델·런타임으로 연결되는 심볼릭 링크를 남긴다. 같은 시험의 반복에는 같은 파일을 쓴다. 다른 빌드의 위치와 도구 버전이 다르면 파일 지문도 달라질 수 있다. 출력 위치를 실험별로 분리하고 원본 조합, 순서, 누락 행까지 비교한다. 영상·모델·특징 벡터·실행 파일은 저장소에 추가하지 않는다.

## 정적 비교

다섯 자세를 등록하는 절차는 기존 순서를 따른다. 원본에서 통과하지 못한 등록 후보를 정식 명단에 넣지 않는다. 단독 성공자를 합친 `pool`과 `back`은 혼동 가능성을 보는 대조군이다. 작은 얼굴의 보완은 방문 중에만 적용한다. 프레임을 확대하기 전의 얼굴 폭과 두 눈 간격, 원본 좌표에 다시 투영한 특징점 일치를 검사한다. 전체 화면에서 찾지 못한 경우의 부분 탐색도 단일 전경이 확인되어야 한다.

인물별로 원본·좌우반전과 저역 통과 표현을 얻고 다섯 자세에서의 일관성을 반영한다. 눈 부근 가림, 조명, 윤곽과 세부 영역을 따로 확인한다. 같은 영상에서 변환한 표현을 새 표본으로 세지 않는다. 세 시점의 연속성, 각 시점의 직접 대조, 후보 간 격차와 복수 통과 여부를 모두 검사한다. 누락·모호·대상 변경은 명시적인 명단 외 거절과 따로 남긴다.

```bash
bash "$src/apple.sh" "$H" supported-audit --build-only "$work/static"
bash "$src/apple.sh" "$H" supported-scale-audit --build-only "$work/scale"
bash "$src/apple.sh" "$H" supported --build-only "$work/normal"
for study in core extended bands stress holdout blind third scale; do
  input="$H/inputs"
  program="$work/static/run"
  case "$study" in
    holdout|blind|third|scale) input="$H/$study" ;;
  esac
  if [ "$study" = scale ]; then program="$work/scale/run"; fi
  "$program" "$input/$study"-* > "$work/$study.tsv"
  python "$audit/split_trace.py" "$work/$study.tsv" "$work/split/$study" "$study" --audit
done
```

`F`는 방문 프레임마다 한 행이다. `Q`는 후보 판정, `D`는 같은 추출값으로 기존 `LocalMatch.identify`를 적용한 대조군이다. `X`와 `Y`는 장면·카메라가 같은 서로 다른 방문 중 한 시점만 바꾼 경우다. `Z`는 명단 순서를 뒤집은 대조 횟수, 섞은 트랙 수, 대상 명단 수를 반영한 비교 횟수다. `stress`의 다인·동점 사례는 한 명만 나온 장면의 혼합 시험과 분리한다.

독립 검증은 자료를 열기 전에 소스와 실행 파일 지문, 시험 순서, 실패 기준을 정한다. `supported`로 실행하고 `split_trace.py`에서는 `--audit`을 뺀다. 입력 순서를 명시해 처음에는 `hd fhd upright wide five fast`, 재검증에는 `fast five wide upright fhd hd`를 사용한다. 두 실행은 각각 별도 프로세스와 새 출력 경로를 쓴다. 결과를 확인한 자료에 맞춰 다시 고친 후보는 그 자료에 대해 독립 검증본으로 취급하지 않는다.

## 동적 등록과 방문

```bash
bash "$src/apple.sh" "$H" supported-motion --build-only "$work/motion"
for channel in mesh plane absent rgb; do
  "$work/motion/run" "$channel" "$H/inputs/motion-fhd" "$H/inputs/extended-fhd" > "$work/ap-$channel.tsv"
done
"$work/motion/run" rgb "$H/inputs/short-hd" "$H/inputs/extended-hd" > "$work/ap-short.tsv"
"$work/motion/run" mesh "$H/inputs/laps-fhd" "$H/inputs/extended-fhd" > "$work/ap-laps.tsv"
for arm in solo pairs; do
  "$work/motion/run" "$arm" "$H/inputs/laps-fhd" > "$work/ap-$arm.tsv"
done
```

`mesh`에는 합성된 640×360 깊이 격자가 있다. 실제 깊이 카메라의 성능을 뜻하지 않는다. `plane`은 평면, `absent`는 깊이 없음, `rgb`는 임의의 행동 지시를 해석할 수 없는 고정된 녹화 자료다. 실제 RGB 사용자가 새로 제시된 동작을 성공시킬 확률은 별도로 측정해야 한다. `solo`는 빈 명단에서 시작하고 `pairs`는 각 단독 성공자와 방문 시퀀스를 대조한다. 실제 누적 등록은 `mesh`와 `laps`에서 확인한다.

## 원거리 등록과 조명

기본 입력에는 없는 1.5m와 2m 등록 동작을 물리적으로 다시 렌더링한다. `supported-admission`은 기존 깊이 등록 경로를, `supported-depth-admission`은 합성 격자에서만 계측하는 대안을 사용한다. 원본과 측정한 두 눈 간격이 10칸 이상 14칸 미만일 때 네 축의 코 주변 형상을 점검한다. RGB 사진만으로 얻은 깊이는 사용하지 않는다. 네 축의 국소 굴곡이 있더라도 미가공 격자 전체에서는 평면 판정이 나올 수 있다. 아래에서 원시 거부를 보존하는 별도 조건을 함께 검증한다.

```bash
bash "$src/apple.sh" "$H" supported-admission --build-only "$work/before"
bash "$src/apple.sh" "$H" supported-depth-admission --build-only "$work/after"
far="$work/far-fhd"
python "$audit/range_replay.py" "$far" control 1500 2000
"$work/before/run" original "$far" > "$work/before.tsv"
traces=(--trace unmodified "$work/before.tsv")
for location in near far; do
  dir="$work/$location"
  mkdir "$dir"
  if [ "$location" = near ]; then clips="$H/inputs/laps-fhd"; else clips="$far"; fi
  "$work/after/run" all "$clips" > "$dir/diagnostic.tsv"
  traces+=(--trace C4c "$dir/diagnostic.tsv")
  for mode in original dim bright sidelight backlit plane absent rgb; do
    "$work/after/run" "$mode" "$clips" > "$dir/$mode.tsv"
    traces+=(--trace C4c "$dir/$mode.tsv")
  done
done
python "$audit/rate_replay.py" "$far" "$work/after/run" "$work/far/rate"
for mode in original dim bright sidelight backlit plane absent rgb; do
  traces+=(--trace C4c "$work/far/rate/$mode.tsv")
done
python "$audit/admission_summary.py" "$work/reports" "${traces[@]}"
python "$audit/admission_order.py" "$work/reports/order.csv" "$work"/{near,far}/diagnostic.tsv
```

`original`은 기본 노출, `dim`은 −1.5 EV, `bright`는 +0.75 EV다. `sidelight`와 `backlit`은 동일한 노출 변환을 선형·방사형 마스크로 섞는다. 실제 조도나 자동 노출 결과가 아니다. `all`의 `solo`와 별도로 재생한 `original`은 같은 촬영 자료이므로 독립 성공 횟수로 합산하지 않는다.

첫 시도는 5.4초다. 15 Hz의 원본 82개 시점 사이에 81개 새 물리 시점을 렌더링해 30 Hz와 대조한다. 처리에 걸린 실제 시간과 영상의 경과 시간은 다르다. 다음 단계는 첫 동작 이후 반대 방향으로 한 바퀴를 더 도는 10.2초짜리 별도 시도다. 이전에 완료된 등록은 같은 시점에 끝나야 하며 기존 5.4초의 관측 내용도 일치해야 한다. 임의 RGB 조건은 새로 제시된 행동에 따라 이후 과정이 달라지므로 지시 전 상태만 대조하며 결과를 별도 음성 대조군으로 보관한다.

```bash
python "$audit/continue_replay.py" "$far" "$work/after/run" "$work/far" "$work/continued"
extra=()
for rate in half rate; do
  for mode in original dim bright sidelight backlit plane absent rgb; do
    extra+=(--trace C4c "$work/continued/$rate/$mode.tsv")
  done
done
python "$audit/admission_summary.py" "$work/continued/reports" "${extra[@]}"
```

`range_replay.py`의 `checksum`과 `clips.tsv`, 두 재생 도구의 `proof.tsv`를 함께 남긴다. 재생 도구는 임시 시퀀스를 하나씩만 만든다. 기존 파일의 체크섬이나 실행 파일 지문이 다르면 연장 검증을 멈춘다.

## 여러 명을 등록했다고 가정한 별도 시험

```bash
bash "$src/apple.sh" "$H" supported-gallery --build-only "$work/gallery"
bash "$src/apple.sh" "$H" supported-gallery-causes --build-only "$work/diagnostic"
for replay in first second; do
  "$work/gallery/run" "$H/inputs/laps-fhd" "$far" > "$work/$replay.tsv"
done
"$work/diagnostic/run" "$H/inputs/laps-fhd" "$far" > "$work/explain.tsv"
python "$audit/gallery_summary.py" "$work/first.tsv" "$work/reports/gallery"
python "$audit/gallery_causes.py" "$work/first.tsv" "$work/second.tsv" "$work/explain.tsv" "$work/reports/gallery/causes.csv"
```

- `C`는 빈 명단에 대하여 기존 촬영 절차를 마친 표본이다. `A`는 방향별 다섯 자세를 모은 후 새 후보를 누적했을 때 생길 명단이다. `U`는 그 명단에 같은 촬영 또는 다른 거리의 등록을 다시 시도한 결과다.
- `base`는 다섯 자세 사이의 모든 조합을 비교한다. `front`는 두 사람 각각의 연속된 정면 세 시점이 상대의 다섯 자세를 명시적으로 거절하는지도 확인한다. `pool`은 단독 촬영을 마친 표본 모두를 넣는 대조군이다.
- `Q`의 `direct`는 원본 전체 명단, `region`은 원본 1인 확인과 복수 근거를 포함한 별도 판정이다. `review`는 두 판정이 모두 같은 사람을 선택해야 한다. 후보 간 충돌과 원본 격차는 추가 `H`행으로 기록한다.
- 승인받는 서비스와의 연결은 없다. 다른 사람으로 잘못 고른 경우와 증거 부족으로 보류한 경우를 분리한다. 명단을 실제로 확대하거나 배포를 허용하는 조건으로 사용하지 않는다.

## 공개 자료의 추가 점수 차 검사

확정된 `Q`행을 그대로 보존하고 선택이 있을 때만 세 시점에서 다른 후보와의 최소 차를 구한다. `W`는 추가 거부 기준이 기존 결과에 줄 영향을 분석하는 용도다. 기존 판정을 바꾸지 않는다.

```bash
bash "$src/apple.sh" "$H" supported-scale-gaps --build-only "$work/gaps"
mkdir "$work/margins"
"$work/gaps/run" "$H/scale/scale"-* > "$work/margins/scale.tsv"
python "$audit/gap_summary.py" "$work/split/scale" "$work/margins" "$work/cross.csv" --study scale
python "$audit/gap_summary.py" "$work/split/scale" "$work/margins" "$work/like.csv" --study scale --like-for-like
```

첫 집계는 선택된 사람의 다수 지지점과 상대 최고점, 두 번째 집계는 최고점끼리 대조한다. 두 방식 모두 세 시점의 다수 지지점 차가 0.05 이상이어야 한다. 다른 공개 장면은 `supported-gaps`에서 같은 방식으로 실행한다. 단독 명단에 경쟁 점수가 있는 것으로 가정하지 않는다.

## 새 세션에서 수집을 끝낸 뒤 중복 판정

앞의 가상 명단은 한 번 통과한 표본을 재사용한다. 다음 진단은 시도마다 디코더에서 같은 영상의 첫 프레임을 다시 읽고 촬영 상태를 새로 만든다. 정면과 네 방향을 모두 채울 때까지 명단에 접근하지 않는다. 진행이 줄어든 시도는 그때 중단해 보고하며 기존인 안내나 등록 승인을 반환하지 않는다.

```bash
bash "$src/apple.sh" "$H" supported-deferred --build-only "$work/deferred"
"$work/deferred/run" "$H/inputs/laps-fhd" > "$work/deferred-near.tsv"
"$work/deferred/run" "$far" > "$work/deferred-far.tsv"
python "$audit/deferred_summary.py" "$work/reports/deferred" \
  --compare "$work/near/diagnostic.tsv" "$work/deferred-near.tsv" \
  --compare "$work/far/diagnostic.tsv" "$work/deferred-far.tsv"
```

- `T`는 프레임을 읽은 시점의 검출 수를, `D`는 실제 방향별 채택 수를 나타낸다. `V`의 측정 완료 플래그가 켜진 경우에만 동일인 여부를 판정할 수 있다. 일관된 다섯 자세와 양쪽의 정면 세 프레임이 서로를 확인해야 동일인으로 분류한다.
- 단독 32회 모두 성공할 때 새 세션은 480개다. 단독 32회, 한 명이 등록된 상태에서 다른 사람 224회, 같은 영상 및 다른 거리의 동일인 각 32회, 정순과 역순 각 32회, 세 음성 대조군 각 32회로 구성한다. 검증기는 성공한 단독 명단을 기준으로 예상 시도를 다시 만든다.
- `outcomes.csv`는 검출한 프레임과 시도, 수집 완료, 추가 가능, 중복 차단, 미완료, 초기화를 분리한다. `eligible_new`는 가상 명단에 새로 추가할 수 있다는 진단이다. 이 시험에는 이용 기록이나 출석을 만드는 단계가 없다.
- `first-change.csv`는 기존 즉시 대조의 방향별 진행이 빈 명단에서의 동일한 입력과 처음 달라진 위치를 세고, 단독 등록에서 선택한 양쪽 다섯 자세의 최고점을 함께 표시한다. 저장한 소수점 다섯 자리 값이 정확히 경계일 때는 어느 쪽으로도 분류하지 않는다.

## 단일 30Hz 세션의 정면 기준

앞의 15Hz·30Hz 결과는 같은 동작에서 관측 시점만 다르다. 두 경로 중 나중에 잘된 쪽을 선택하지 않는다. 이 실험은 같은 30Hz 입력의 첫 프레임에서 시작해 촬영 엔진을 한 번씩만 진행한다. 기존 검사로 통과한 정면 후보에 다음 제약을 더한다.

- 최근 160ms에 한 사람의 유효한 관측이 3개 이상 있어야 한다. 시간 역행·67ms 초과 간격·얼굴 누락·다인 장면은 이전 관측과 이어 붙이지 않는다.
- 직전 채택 뒤 96ms 이상 지났고 눈·입을 기준으로 정규화한 수평·수직 코 위치가 최근 중앙값에서 0.018 미만이어야 한다. 거리·인물·조명이나 다음 프레임은 사용하지 않는다. 0.018은 기존 TrialTake에서 독립적인 이동으로 취급하는 양이다.
- 정면 후보를 더 기다린 시각은 `T`에 `neutral-window`로 표시한다. 그 프레임의 특징을 보관하거나 진행에 더하지 않는다. 기존 촬영 거부와 추적 중단은 그대로 적용한다.

```bash
swiftc -j 1 "$audit"/{NeutralCadence,NeutralChecks}.swift -o "$work/check-clock"
"$work/check-clock"
bash "$src/apple.sh" "$H" supported-neutral-admission --build-only "$work/clock"
python "$audit/rate_replay.py" "$far" "$work/clock/run" "$work/window"
python "$audit/neutral_summary.py" "$work/far" "$work/window" "$work/paired.csv"
```

`paired.csv`는 반복 사용한 시퀀스 16개의 정렬·지문을 대조한 뒤 시도별로 기존 15Hz, 기존 30Hz, 단일 30Hz 후보의 결과와 5초 내 완료 여부를 따로 나타낸다. 무작위 동작을 따르지 않는 RGB 재생은 새 지시에 대한 독립적인 음성 대조다. 입력이 같더라도 지시가 달라질 수 있다.

## 정면 보류 시 부가 연산의 비용

빈 명단에서 한 사람의 보류할 표본에 한해 직접 대조용 벡터는 추출하고 폐기될 부가 변환만 생략했다. 기존 영상 두 묶음의 기본 노출을 같은 순서로 읽고, 두 번째 재생에서는 실행 파일의 순서만 반대로 바꾼다.

```bash
bash "$src/apple.sh" "$H" supported-neutral-cost --build-only "$work/cost"
for pass in 1 2; do
  tools=(clock cost)
  if [[ "$pass" == 2 ]]; then tools=(cost clock); fi
  pairs=()
  for clips in "$H/inputs/laps-fhd" "$far"; do
    name=${clips##*/}
    for tool in "${tools[@]}"; do
      "$work/$tool/run" original "$clips" > "$work/$pass-$tool-$name.tsv"
    done
    pairs+=(--compare "$work/$pass-clock-$name.tsv" "$work/$pass-cost-$name.tsv")
  done
  python "$audit/neutral_cost.py" "$work/$pass.csv" "${pairs[@]}"
done
```

검출 수와 안내를 포함한 모든 관측값과 결과가 같을 때만 실행 시간 통계를 낸다. 측정 구간은 디코딩과 깊이 격자 읽기 이후부터 판정까지다. 재생 호스트의 동시 작업에 따라 달라지며 센서 응답 속도와 기기별 실시간 프레임률을 나타내지 않는다. 타이밍을 재측정한 시도를 등록 성공 수에 더하지 않는다.

## 정면 관측과 원시 격자 보존

합성 얼굴 8명의 두 거리와 조명 5개를 같은 순서로 비교한다. 정면 800ms 동안 15Hz의 13시점과 30Hz의 25시점을 읽는다. 겹치는 13시점은 검출 수, 원시 판정, 공간 보정 결과가 모두 같아야 한다. 시점 사이의 관측이 달라져 연속 확인은 달라질 수 있다. 이 진단은 특징을 저장하거나 신원을 결정하지 않는다.

- `supported`는 동결된 공간 보정 기준선이다. 개발군의 2m에서 원본 격자가 평면으로 판정된 일부 노출을 보정 뒤 약한 굴곡으로 바꿨다. 운영에 적용하지 않는다.
- `residual`은 원본과 위치 보정 결과가 모두 불확실하고 두 격자에 각각 네 방향 굴곡이 있는 경우만 대칭 공간 필터를 한 번 더 적용한다. 평면에 대한 기존 보정의 한계는 남는다.
- `native-veto`는 두 번째 후보와 같은 처리 전에 원본을 확인한다. 평면·결측·작은 눈 간격·형식 오류인 격자는 가공하지 않는다. 작은 눈 간격의 경우 원래의 별도 이동 검증이 남는다. 다른 세 종류에서 촬영 표본이 늘면 검산이 실패한다.

```bash
for test in residual native-veto; do
  bash "$src/apple.sh" "$H" "$test-check"
done
for test in supported residual native-veto; do
  bash "$src/apple.sh" "$H" "$test-front-signal" --build-only "$work/sensor-$test"
  python "$audit/front_signal.py" "$far" "$work/sensor-$test/run" "$work/front-$test"
done
python "$audit/signal_changes.py" "$work/front-supported" "$work/front-residual" "$work/spatial"
python "$audit/signal_changes.py" --native-veto "$work/front-residual" "$work/front-native-veto" "$work/veto"
```

## 공간 보정과 촬영 표본의 대조

같은 촬영 엔진을 각 속도에서 한 세션으로 실행한다. 시도별로 잘된 경로를 골라 합치지 않는다. 앞서 만든 15Hz·30Hz 촬영 자료에 대해 동작과 센서 입력 지문이 같은지 비교한다. `front_intervals.py`는 정면 세 표본 사이의 간격이 각각 1~550ms이고 총 1,200ms 이내인지 판독한다. 진행이 떨어진 경우에도 연속 촬영 성공으로 세지 않는다.

```bash
for test in residual native-veto; do
  bash "$src/apple.sh" "$H" "$test-depth-admission" --build-only "$work/adm-$test"
  here="$work/capture-$test"
  mkdir "$here"
  python "$audit/rate_replay.py" "$far" "$work/adm-$test/run" "$here/rate"
  traces=()
  visits=()
  for mode in original dim bright sidelight backlit plane absent rgb; do
    "$work/adm-$test/run" "$mode" "$far" > "$here/$mode.tsv"
    for record in "$here/$mode.tsv" "$here/rate/$mode.tsv"; do
      traces+=(--trace "$test" "$record")
      visits+=("$record")
    done
  done
  python "$audit/admission_summary.py" "$here/reports" "${traces[@]}"
  python "$audit/front_intervals.py" "$here/reports/front-times.csv" "${visits[@]}"
  python "$audit/neutral_summary.py" "$work/far" "$here/rate" "$here/reports/paired.csv"
done
here="$work/capture-native-veto"
python "$audit/native_audit.py" 15 "$here" "$work/front-native-veto" "$here/reports/native-15.csv"
python "$audit/native_audit.py" 30 "$here/rate" "$work/front-native-veto" "$here/reports/native-30.csv"
```

원시 격자 판정은 `T`의 관측 상태에 `|raw=`로 표시한다. 추가 진단을 위해 격자를 한 번 더 읽으므로 해당 실행 파일은 속도 비교에서 제외한다. RGB 전용 무작위 지시, 평면과 깊이 누락 대조군의 미완료를 본인 대조 거부나 촬영 성공으로 집계하지 않는다.

## 방문 영상의 원시 평면 확인

동적 등록과 방문 명령에서 쓴 `supported-motion` 명단을 그대로 비교한다. 등록 절차를 바꾸지 않고 방문 단계에서만 원래 `AttendanceScan`의 방향 기준을 사용해 평면·결측·간격 부족·형식 오류 격자를 그대로 넘긴다. 보존해야 하는 입력을 확인 판정으로 바꾸거나, 평면 뒤에 세 번의 유효한 깊이 관측을 받기 전에 회원을 선택하면 검산을 중단한다.

```bash
scan="$work/native-scan"
bash "$src/apple.sh" "$H" native-veto-motion --build-only "$scan"
for mode in mesh plane absent rgb; do
  "$scan/run" "$mode" "$H/inputs/motion-fhd" "$H/inputs/extended-fhd" > "$scan/ap-$mode.tsv"
done
"$scan/run" rgb "$H/inputs/short-hd" "$H/inputs/extended-hd" > "$scan/ap-short.tsv"
"$scan/run" mesh "$H/inputs/laps-fhd" "$H/inputs/extended-fhd" > "$scan/ap-laps.tsv"
for mode in solo pairs; do
  "$scan/run" "$mode" "$H/inputs/laps-fhd" > "$scan/ap-$mode.tsv"
done
python "$audit/native_visits.py" "$work" "$scan" "$work/visit-report"
```

## 동일한 보호 조건에서 안내 동작만 바꾸는 시험

원래 타원 동작은 한쪽을 향해 회전하는 도중 경로를 시작하고 끝낸다. 비교할 안내는 정면으로 1초를 보낸 뒤 0.6초 동안 옆을 향하고, 3.2초 동안 온전한 타원을 그린 뒤 0.6초 동안 정면으로 돌아오게 한다. 양쪽 모두 5.4초이며 계산에 쓰는 좌우 23도·상하 16도와 눈 깜박임, 표정, 이동, 카메라와 잡음 시드는 유지한다. 촬영 지시대로 합성 모델을 움직였을 때의 비교다. 실제 사용자에게 같은 동작을 요구할 때의 효과는 실기기에서 별도로 측정해야 한다.

```bash
before="$work/capture-native-veto"
cue="$work/guided"
python "$audit/cue_replay.py" "$far" "$work/adm-native-veto/run" "$cue"
traces=()
for rate in half rate; do
  if [ "$rate" = half ]; then fps=15; else fps=30; fi
  python "$audit/native_audit.py" "$fps" "$cue/$rate" "$work/front-native-veto" "$cue/native-$fps.csv"
  for mode in original dim bright sidelight backlit plane absent rgb; do
    traces+=(--trace guided "$cue/$rate/$mode.tsv")
  done
done
python "$audit/admission_summary.py" "$cue/reports" "${traces[@]}"
python "$audit/cue_comparison.py" "$before" "$cue" "$cue/reports/paired.csv"
python "$audit/cue_summary.py" "$work/summary" \
  --arm C4c "$work/far" "$work/far/rate" \
  --arm R2 "$work/capture-residual" "$work/capture-residual/rate" \
  --arm Veto "$before" "$before/rate" \
  --arm Cue "$cue/half" "$cue/rate"
```

검산기는 같은 카메라와 실행 파일, 거리·대상 순서 및 정면 1초의 전체 관측이 일치하는지 확인한다. 무작위 RGB 요청이 달라지는 경우 지시 전까지만 비교한다. 최초 5초 안에 촬영을 마친 경우와 5.4초 전체에서 마친 경우를 구분한다. 두 지시나 두 속도에서 하나씩 성공한 기록을 합치지 않는다.

`summary.csv`는 속도와 거리별로 다섯 조명의 촬영 결과를 집계한다. `observations.csv`는 조명별 세부 결과, `negative.csv`는 평면·결측·녹화 대조군을 담는다. 미완료 한 회에 여러 방향이 부족할 수 있다. 중앙값과 P95는 촬영을 마친 경우의 영상 경과 시간이다.

## 동일한 2m 방문의 관측 빈도 비교

원시 평면 검사를 유지한 방문 실험에서 2m에 해당하는 12개 동작 전부를 재생한다. 촬영 구간은 각각 1.5초로 고정한다. 10Hz의 원본 16개 관측을 전부 보존하고 30Hz에 필요한 중간 30개는 같은 3D 동작에서 렌더링한다. 새 영상은 64MiB 안에서 임시 보관하고 재생을 마치면 지문과 수치만 남긴다. 별도 실행 파일을 만들지 말고 앞서 실행한 `native-veto-motion`과 같은 파일을 사용한다.

```bash
dense="$work/visit-fhd30"
python "$audit/visit_rate.py" "$H/inputs" "$scan/run" "$dense"
python "$audit/visit_alignment.py" "$scan" "$dense" "$dense/report"
```

단독 등록 후 대조, 두 종류의 누적 등록 및 고정 명단, 평면·깊이 누락 대조군을 나눠 본다. 동일한 방문과 명단을 반복 대조한 횟수와 고유한 방문 수를 구별한다. `shared`는 두 재생이 종료되기 전 모두 관측한 시점 수다. `after_veto`는 마지막 평면이나 형식 오류 후 남은 유효 깊이 관측 수이며 대조에 채택한 특징 수와는 다를 수 있다. 각 시점은 녹화 영상의 경과 시간으로, 기기에서의 실시간 처리 지연을 의미하지 않는다.

검산 시 판정 직전까지 유효 깊이 관측 세 번이 180~550ms 간격에 들어오고 첫 시점부터 마지막까지 1,200ms 이내인지도 확인한다. `evidence_span_ms`는 거부 이후 첫 유효 관측부터 마지막 유효 관측까지의 시간이며 근거가 없으면 빈칸이다. 360ms 미만이면 세 시점을 확보할 수 없다. 주어진 시점을 모두 순서대로 전달하므로 실제 앱의 프레임 선택 주기나 30fps 처리 성능을 검증하는 실험에는 해당하지 않는다.

## 회전 폭을 줄이고 네 방향을 지날 때 감속하는 안내

좌우 17도, 상하 16도를 기준으로 동작을 미리 정했다. 원본 동작에 있던 좌우 0.6도와 상하 0.4도의 흔들림을 유지한다. 처음 1초 정면 유지, 진입과 복귀에 각 0.5초, 회전에 3.4초를 쓴다. 네 축을 지날 때 각속도를 줄이고 대각선에서 높인다. 실제 카메라 입력이나 이전 판정에 따라 동작을 변경하지 않는다. 앞의 두 동작과는 별개 개발 자료로 취급한다.

```bash
compact="$work/compact"
python "$audit/cue_replay.py" "$far" "$work/adm-native-veto/run" "$compact" --movement compact
python "$audit/native_audit.py" 15 "$compact/half" "$work/front-native-veto" "$compact/native-15.csv"
python "$audit/native_audit.py" 30 "$compact/rate" "$work/front-native-veto" "$compact/native-30.csv"
python "$audit/cue_comparison.py" "$before" "$compact" "$compact/paired.csv"
python "$audit/cue_summary.py" "$compact" --arm Veto "$before" "$before/rate" \
    --arm Cue "$cue/half" "$cue/rate" --arm Compact "$compact/half" "$compact/rate"
python "$audit/cue_positions.py" "$before" "$cue" "$compact" "$compact/positions.csv"
```

`positions.csv`의 각도는 렌더링할 때의 물리적인 회전각이다. 보고용으로 좌우 15도와 상하 12도를 넘긴 구간을 따로 센다. 대각선에서는 두 범위에 들어갈 수 있어 구간별 수를 더하지 않는다. `scheduled_per_visit`는 영상 끝까지 계획한 시점의 수, `observed`는 각 시도에서 판정이 끝나기 전까지 읽은 관측의 합, `sector_shortage`는 해당 방향이 부족한 시도 수다. 각도 구간만으로 방향이 채워지지 않은 이유를 단정할 수 없다.
