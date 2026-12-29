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

기본 입력에는 없는 1.5m와 2m 등록 동작을 물리적으로 다시 렌더링한다. `supported-admission`은 기존 깊이 등록 경로를, `supported-depth-admission`은 합성 격자에서만 계측하는 대안을 사용한다. 원본과 측정한 두 눈 간격이 10칸 이상 14칸 미만일 때 네 축의 코 주변 형상을 점검한다. 원본 근거가 없으면 공간 필터로 입체감을 만들지 않는다. RGB 사진만으로 얻은 깊이는 사용하지 않는다.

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
