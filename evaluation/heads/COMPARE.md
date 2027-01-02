# 합성 얼굴 대조 재현

[판독 결과와 남은 문제](../../docs/results/heads-448.md)에서 기본 명단과 독립 촬영, 실기기 재생을 나눠 볼 수 있다.

[기존 측정](README.md)과 [원본 화면](VIEWER.md)을 먼저 준비한다. #448은 같은 입력을 여러 판정 방식으로 비교하는 독립 시험 도구다. 운영 사용자·출석 자료를 읽거나 카메라로 촬영하지 않는다. 실제 기기에서 합성 이미지를 재생했더라도 카메라로 촬영한 성적과는 구분한다.

## 안경테와 자세를 분리해서 검증하기

[4·5차 후속 시험](../../docs/results/heads-448-eyewear.md)은 최초 결과를 그대로 두고 두 변수만 바꾼다. [준비 절차](README.md)에 따라 Apple Silicon Mac에서 합성 자료, 모델과 런타임을 준비한다. 아래 Bash 명령은 원본 4·5차 입력과 Apple 원본 로그가 있는 `RUN`을 사용한다. `apple/v4`에는 원본과 직접 대조 로그가 모두 필요하다. 기존 파일이 없다면 [기본 입력](README.md)과 [판독 방법](fusion/README.md)의 `supported` 방식으로 4·5차를 먼저 재생한다.

```bash
set -euC -o pipefail
umask 077
export PYTHONPATH="$PWD/evaluation"
src=evaluation/heads
H="$PWD/.local/heads"
RUN="$H"
work=$(mktemp -d "$H/eyewear.XXXXXXXX")
bash "$src/apple.sh" "$H" supported --build-only "$work/bin"
for study in fourth fifth; do
  for arm in bare front front-bare; do
    trial="$work/$study-$arm"
    mkdir "$trial"
    python "$src/eyewear_input.py" "$RUN/$study" "$trial/input" "$study" "$arm" > "$trial/generation.log"
    folders=()
    for camera in hd fhd upright wide five fast; do
      folders+=("$trial/input/$study-$camera")
    done
    "$work/bin/run" "${folders[@]}" > "$trial/trace.tsv"
    python "$src/fusion/split_trace.py" "$trial/trace.tsv" "$trial/results" "$study"
  done
done
python "$src/eyewear_review.py" "$RUN" "$work" "$work/report"
```

원본 로그가 있는 환경에서는 `--android`를 마지막 명령에 추가하면 Android 4D의 **기존 결과만** 별도로 검산한다. 입력 묶음이 누락되거나 지문, 고정 명단, 수정하지 않은 관측과 판정이 하나라도 바뀌면 비교를 중단한다.

- `proof.csv`는 순서, 입력, 명단, 판정과 파일 지문을 구분한다.
- `comparisons.csv`에서 `candidate`와 `direct`는 같은 촬영을 다른 규칙으로 판독한 결과다. `all`은 전체, `optical`은 안경이 있던 방문, `unchanged`는 나머지 방문이다. 인물과 카메라 등 중첩된 집계를 더하지 않는다.
- `cross.csv`는 안경을 벗은 상태에서 자세만 바꾸거나, 정면에서 안경테만 바꾼 대조다. `primary.csv`에는 주 명단의 6개 카메라와 네 집단별 95% 기준을 유지한다. 명시 거부만 명단 밖 정답으로 인정한다.

## 비교 화면 다시 만들기

새 결과 화면을 만들 때는 원본 입력과 로그를 그대로 둔다. Bash에서 [기본 준비](README.md)를 마친 뒤 저장소 루트에서 실행한다.

| 셸 변수 | 필요한 자료 |
| --- | --- |
| `BASE` | #444의 `inputs/`와 `out/`을 포함한 폴더 |
| `RUN` | 추가 입력 및 Apple·Android 판독 로그 폴더 |
| `PLAN` | 비교 화면의 재현 설정에서 받은 `study-plan.json` |
| `VIEW` | `index.html`과 `assets/`가 있고 아직 `comparison/`은 없는 원본 뷰어 사본 |

```bash
set -euo pipefail
umask 077
export PYTHONPATH="$PWD/evaluation"
src=evaluation/heads
python -m unittest discover -s "$src" -p 'test_*.py'
python "$src/make_comparison.py" "$BASE" "$RUN" "$PLAN" "$VIEW"
(cd "$VIEW/comparison" && shasum -a 256 -c sha256.txt)
```

휴대전화는 개인 경로 유출을 막기 위해 설정 파일과 분리했다. 같은 판정 코드로 수행한 두 실행을 포함하려면 위 `make_comparison.py` 명령 뒤에 `--phone "$FIRST" "$REV"`와 `--phone "$SECOND" "$REV"`를 추가한다. 두 폴더에는 해당 실행의 `run.json`, `report.json`, `before.tsv`, `after.tsv`가 필요하다. `REV`에는 판정 코드의 Git 커밋 해시를 넣는다. 같은 후보에서 이미 사용한 재생 순서·로그가 발견되거나 원본 입력 지문과 다르면 집계를 중단한다.

V2와 C4c를 함께 볼 때는 아래처럼 부른다. 각 `--phone-build`는 표시 이름, 판정 코드 커밋, 계측 코드 커밋, 단말 실행 기록에 내장된 빌드 지문 순이다. 내장 빌드 지문은 실행 파일 전체의 해시와 다를 수 있다. `V2_FIRST`와 `C4_FIRST`는 기존 방식을 먼저 재생한 폴더, `V2_SECOND`와 `C4_SECOND`는 후보를 먼저 재생한 폴더다. 추가 실행이 아직 없다면 해당 `--phone` 인자만 생략한다.

```bash
v2=8ddbb978a549f9b6b2e3b6efcc8398e47b473ac9
c4=4d441adb172eb0f85322061c7105af5cf25e9379
python "$src/make_comparison.py" "$BASE" "$RUN" "$PLAN" "$VIEW" \
  --phone-build V2 "$v2" 14cb425efe943ea9c52dfd518bd2c064c2405652 7c3786644dc0e03d54cb74763885b10e75a767946a6be534bd0594effb31c561 \
  --phone-build C4c "$c4" d613ddec6bdeac15aba5ae51998fe98cd3f851b4 23d6b2a0007597bf38e926e3c1543b0eb2ff0372a6ab5405381e0a9452bf487e \
  --phone "$V2_FIRST" "$v2" --phone "$V2_SECOND" "$v2" \
  --phone "$C4_FIRST" "$c4" --phone "$C4_SECOND" "$c4"
```

기기에 같은 이미지를 재생한 두 번의 결과는 개별적으로 기록한다. `phone_timing.csv`는 방문마다 세 프레임의 처리 시간을 합한 뒤 카메라별 120회 및 전체 720회에서 평균과 최근접 순위 P95를 구한 결과다. 실제 인증 속도는 미검증이다. `phone_order.csv`에서 소스와 빌드, 카메라 순서, 등록 명단, 최종 판정의 지문을 비교할 수 있다. V2의 카메라 순서는 프레임 로그에서 읽고, C4c에서는 실행 기록의 순서와 일치해야 한다.

웹 프로젝트의 Playwright와 해당 브라우저가 설치된 환경에서 다음 검사를 실행할 수 있다. 브라우저 실행 파일을 직접 지정하려면 마지막에 경로를 추가한다.

```bash
node "$src/check_comparison.cjs" "$VIEW/comparison" chromium
node "$src/check_comparison.cjs" "$VIEW/comparison" webkit
```

## 개발 중간본 다시 만들기

두 순서의 기기 재생을 포함한 1~3차 묶음과 [개발 부록](../../docs/results/heads-448-development.md)에 기록된 원본 로그를 준비한다. 이때 `FIRST_REPORT`는 해당 묶음의 `study-plan.json`과 `sha256.txt`가 있는 폴더다. 아래 명령은 최종 화면과 다른 `comparison-preview` 폴더만 새로 만들며 기존 결과를 덮어쓰지 않는다.

```bash
python "$src/make_interim.py" "$FIRST_REPORT" "$RUN" "$VIEW"
(cd "$VIEW/comparison-preview" && shasum -a 256 -c sha256.txt)
node "$src/check_comparison.cjs" "$VIEW/comparison-preview" chromium
node "$src/check_comparison.cjs" "$VIEW/comparison-preview" webkit
```

중간본 전용 `interim_summary.csv`는 4B·4C의 공개 자료별 집계다. `interim_cases.csv`는 이름 오선택과 정상적인 등거리 보류를 포함해 본인 일치·명시적 거부 외의 모든 판정을 보존한다. 독립 시험의 분모에 합산하지 않는다.

## 입력과 판독 이력

- 최초 판독은 `BASE/out/`에 보존한다. 1차 이후의 기존 방식 재실행은 `RUN/apple/ap-<study>-before.tsv`와 `RUN/android/an-<study>-before.tsv`에 저장한다.
- 후보의 기본 파일명은 `ap-<study>.tsv` 또는 `an-<study>.tsv`다. 1차 후보만 각 플랫폼 폴더에 직접 두고 다른 후보는 `v2/`, `v3/`처럼 별도 디렉터리에 둔다. `locked`는 이전의 동적 등록 명단을 유지하고 인증만 비교한 `apple/provisional/locked-pairs.tsv`다.
- 처음 보는 시험 묶음은 `independent`에 한 번만 지정한다. `partial`은 일부 시험만 재생했음을 표시한다. `direct`가 참이면 같은 프레임의 판정을 별도로 기록한 `-direct.tsv`가 필요하다. `repeats`는 같은 후보 폴더 아래 `repeat/`에 별도 로그를 둔다. 두 실행의 실제 등록·판정 순서를 확인한다.
- 인원별 추가 실험은 `scale_commit`을 함께 기록한 경우에만 `repeats`에 `scale`을 지정할 수 있다. 이 실험은 공개 자료를 다시 이용하므로 `independent`에 넣을 수 없다. 첫 재생의 순서가 FHD·HD·광각이면 재검사는 광각·HD·FHD이고, HD·FHD·광각이면 광각·FHD·HD이다. 등록 인물과 촬영 시점의 순서는 두 경우 모두 바꾸지 않는다.
- 추가 입력 폴더는 `RUN/<study>/<study>-<camera>/`다. 1·2차는 원래 등록 프레임과 바이트 단위로 대조한다. 규모군은 2차의 기존 장면도 재사용했다. 3차 이후 등록부터 다시 측정한다. [1차](../../docs/results/heads-448-plan.md), [2차](../../docs/results/heads-448-blind.md), [3차](../../docs/results/heads-448-third.md), [4차](../../docs/results/heads-448-fourth.md), [5차](../../docs/results/heads-448-fifth.md) 및 [실행 순서](../../docs/results/heads-448-order.md)를 참조한다.
- 최초와 순서 변경 재생은 판단별 근거를 서로 대조하며 합산하지 않는다. 동일한 프레임 처리 시간까지 통째로 복사한 기록은 인정하지 않는다.
- Apple·Android 개발용 기본 6종은 직접 대조도 기록한 경우에만 `repeats`에 `core`를 넣는다. 첫 순서는 `fast fhd five hd upright wide`, 재검사는 `wide upright hd five fhd fast`다. 이 재검사는 4·5차의 처음 보는 방문과 분리한다. 기존 실행과 재검사 양쪽의 촬영 순서별 SHA-256은 [compare_order.py](compare_order.py)의 `CORE_PROOF`로 대조한다. 재검사를 실행하면 해당 플랫폼의 `repeat/`에 `ap-core.tsv`와 `ap-core-direct.tsv`, 또는 `an-core.tsv`와 `an-core-direct.tsv`를 함께 남긴다.
- 여덟 명의 동적 등록을 추가로 검사했다면 Apple의 `sessions`에 `ap-pairs`와 `ap-laps`를 지정하고 `gallery_revisions` 배열에 등록 진단과 판정 사유 출력 커밋의 40자리 해시를 차례로 넣는다. 같은 후보의 `admission/gallery/`에 `orders.csv`, `duplicates.csv`, `scans.csv`, `causes.csv`를 모두 두어야 한다. 보류자를 포함한 명단과 정면 보완 명단을 분리하고 기존 판정과 다중 근거가 모두 일치한 결과를 우선 표시한다.
- [별도 등록 실험](fusion/README.md)의 `C4c` 첫 동작은 같은 후보의 `admission/`에서 `summary.csv`, `distances.csv`, `unfinished.csv`를 검산한다. 이때 `sessions`에 `ap-laps`를 포함하고 `enrollment_commit`에 합성 깊이 보조 커밋의 40자리 해시를 지정한다. 15Hz와 30Hz는 같은 동작의 재생 자료다. 각 조건에서 완료한 인원은 최대 8명이므로 최근접 순위 방식의 P95가 최댓값이다. 평면·깊이 누락·RGB 재생이 하나라도 등록되면 해당 후보를 배포 불가로 표시한다.
- 촬영을 마친 뒤 중복을 검사하는 실험은 `deferred_commit`에 후속 실험의 40자리 커밋 해시를 지정한다. 첫 동작의 `admission/checksums.csv`와 `admission/deferred/{checksums,outcomes,first-change}.csv`를 둔다. 공통 입력·기존 판독의 지문과 실제 방문별 집계를 대조한다. 동일인 재등록 차단, 다른 사람을 추가할 수 있는 경우, 평면·깊이 누락·RGB 고정 재생을 별개로 해석한다.
- 원거리 연장 실험은 `continuation_commit`에 입력 생성기의 40자리 커밋 해시를 지정한다. Apple v4의 `admission/`과 `admission/continued/` 두 곳에 `{summary,distances,unfinished,checksums}.csv`를 넣고, `admission/front-times.csv`는 정면 표본 시각을 산출한 812c67b 버전으로 둔다. 판독 원본인 `RUN/apple/range/c4c/`의 시나리오별 TSV와 `rate/`, `twolaps/{half,rate}/`, `twolaps/proof.tsv`도 필요하다. 1.5·2m의 5초 이내 등록과 10.2초까지 연장한 결과는 같은 시도를 다른 시점에서 집계한 값이다. 정면 시각 검산만으로 촬영 후 중복 검사를 통과했다고 해석할 수 없다.

### 입력을 다시 생성할 경우

이미 있는 원본을 덮어쓰지 않도록 새 작업 공간에서 진행한다. 기본 렌더링 재료와 `raster.dylib`는 `.local/heads`에 두고, 기존 카메라별 `core-*` 묶음은 `.local/heads/inputs`에서 읽을 수 있게 준비한다. 새 입력을 생성한 공간을 위 `RUN`으로 사용한다. 재생성한 입력의 지문이 기존과 다르면 같은 입력의 근거로 쓸 수 없다.

```bash
H="$PWD/.local/heads"
for study in holdout blind scale; do
  python "$src/make_holdout.py" --suite "$study"
  python "$src/verify.py" "$H/$study/$study"-*
done
for study in third fourth fifth; do
  for camera in hd fhd upright wide five fast; do
    python "$src/produce.py" "$study" "$camera"
  done
  python "$src/verify.py" "$H/$study/$study"-*
done
```

### 판독 형식

`F` 프레임, `R` 등록, `I` 단독 상태, `P` 등록 충돌, `O` 명단 순서 또는 `G` 인원별 명단, `Q` 방문 결정을 보존한다. 직접 비교군에서는 판정과 점수만 바꾼다. 두 파일의 추출 측정치, 등록 이력, 방문 키가 다르면 결과를 만들지 않는다. 동적 자료는 기록된 시점 전체가 필요하다.

Apple의 `supported` 계열은 정적 `Q`와 직접 비교 `D`를 함께 출력한다. 두 방식에 공통 행을 각각 남기고 직접 비교 파일에서는 `D`의 첫 필드만 `Q`로 바꾼다. Android의 독립 에뮬레이터에서는 `android.sh`에 `HEAD_INPUTS`로 묶음의 부모 폴더를 지정할 수 있다. `HEAD_PAIRED=true`와 `HEAD_DIRECT_OUT`을 함께 주면 직접 비교 기록이 지정한 새 파일에 저장된다. JUnit 완료를 확인하고 원본을 보존한다.

혼합 관측 시험 `mixed`는 공개 개발 자료에서만 진행한다. 3차는 `ap-mixed.tsv` 또는 `an-mixed.tsv`, 다른 묶음은 `ap-mixed-<study>.tsv` 등이며 직접 비교군은 `-direct.tsv`다. 두 파일 모두 `X`행만 남긴다. Apple 직접 비교의 `Y`행은 첫 필드를 `X`로 바꾼다. 각 파일에 대해 원본 TSV 또는 gzip으로 압축한 `.tsv.gz` 중 하나만 둔다.

`mixed_summary.csv`의 `scene`은 단독(`single`), 앞사람이 바뀐 다인 장면(`foreground`), 두 사람이 같은 거리에 있는 장면(`tie`)을 구분한다. 마지막 두 조건은 `stress`에서만 사용한다. 다인 장면의 교체 전후에 같은 사람이 배경에 남을 수 있다. 동일 거리에서는 정답 인물을 지정하지 않으며, 혼합 시험에서는 이름을 선택하면 모두 실패다. 특징 부족과 관측 불일치를 미등록자 명시 거부율에 합산하지 않는다.

`repeat_scale_mixed`를 참으로 설정하려면 `repeats`와 `mixed` 양쪽에 `scale`을 지정하고, 원본과 같은 확장자로 `repeat/`에 인원별 혼합 로그를 추가한다. 정적 대조만 반복한 경우에는 지정하지 않는다. 두 실행은 `mixed_summary.csv`와 `repeat_mixed_summary.csv`로 분리한다. 후자의 `changed_candidate`와 `changed_direct` 열에는 카메라와 방문 쌍, 관측 위치, 명단별로 판정 사유 또는 선택 결과가 달라진 수를 기록한다.

`repeat_core_mixed`는 기본 카메라 여섯 종류를 섞은 시험의 재검사를 기록한다. `mixed`와 `repeats` 양쪽에 `core`를 넣고, 첫 실행의 혼합 파일과 같은 이름으로 `repeat/`에 남긴다. 기본 역순 대조에서 혼합 시험을 수행하지 않았다면 이 옵션을 지정하지 않는다. 기본 6종과 인원별 검사를 모두 재실행한 경우 표의 `study`로 구분한다.

## 수치 해석

### 공개한 8묶음에서 99.8% 확인

Apple 4C와 Android 4D의 최초 실행에서 기본 6종, 1·2·3차, 확장, 환경, 거리, 인원별 대조만 집계한다. 이 자료들은 후보 조정에 사용했으므로 4·5차 독립 시험의 성적으로 합치지 않는다. 역순 재실행, 직접 대조, 실기기 재생, 혼합 입력과 연속 촬영도 따로 둔다.

- `target_rosters.csv`는 출처별 명단의 대조 결과다. 같은 명단을 여러 카메라로 방문하면 대조 건수는 늘어나도 등록자는 늘지 않는다.
- `target_studies.csv`는 플랫폼과 자료 묶음마다 한 줄이다. 명단별 합계가 첫 실행의 `security.csv`와 같은지 검사한다.
- `target_subsets.csv`는 플랫폼별 합계와 두 플랫폼 합계를 담는다. `all`이 전체 결과다. 성적을 확인한 뒤 전체 정답률로 선별한 `met_total`과 본인·거부 각각으로 선별한 `met_both`에는 선택 편향이 있다. 두 행은 서로 겹치므로 더하지 않는다.

전체 정답 수는 본인 일치와 명단 밖 명시적 거부의 합이다. 거리가 같아 가장 앞 사람을 지정할 수 없는 경우는 정답률에서 제외하고 동률 및 오선택 열에 별도로 남긴다. 모호·미완료·불일치·본인 거부는 분모에 남긴다. 정확한 비율은 `정답 수 × 500 ≥ 분모 × 499`로 비교하고 분모가 없으면 미검증이다. 99.8%는 사후 요청한 개발 자료 확인 기준이며 독립 시험의 사전 기준은 그대로 유지한다.

화면의 [4차 시험 전 오선택 기록](../../docs/results/heads-448-development.md)은 `development.md`로 함께 제공한다. 개발 중 안경과 교체 관측에서 드러난 실패, 최종 동결한 두 후보의 공개 자료 검산과 파일 지문을 담았다. 이 수치는 독립 자료나 재검사 결과에 합산하지 않는다.

[누적 등록과 원거리 실험](../../docs/results/heads-448-appendix.md)은 `registration-research.md`에서 별도로 볼 수 있다. Android의 등록 순서 대입과 Apple의 원거리 촬영·방문 재생은 별도 개발 자료에 해당한다. 선택한 후보의 성적이나 독립 시험에 포함하지 않는다.

| 파일 | 확인하는 항목 |
| --- | --- |
| `verification.md`, `orders.csv`, `fingerprints.csv` | 후보별 전체 건수, 선택 결과와 명단의 지문, 입력별 지문 |
| `phone_order.csv`, `phone_timing.csv`, `phone_exceptions.csv` | 실행별 세 프레임 합계, 내장 지문과 점수를 포함한 정렬 지문, 같은 방문이 여러 명단에서 미달한 사례 |
| `cells.csv`, `fresh_cells.csv` | 고정 명단과 신규 명단 각각의 카메라·집단별 일치 또는 명시적 거부 |
| `scope_detail.csv`, `scope_summary.csv` | 방문 기기, 등록 거리와 명단별 95% 달성 여부. 본인과 명단 외 집단을 분리 |
| `security.csv`, `incidents.csv`, `risk_groups.csv` | 전체 명단의 오선택, 개별 사례, 여러 명단에서 반복된 동일 사례 |
| `scale_summary.csv`, `scale_mutual.csv` | 실제 등록된 인원, 단독 성공자를 합친 모의 명단, D와 O의 양방향 검사 |
| `motion_enrollment.csv`, `motion_distances.csv` | 등록·방문 거리별 판정과 입력 시간. 영상 시점과 처리 시간을 구분 |
| `motion_galleries.csv` | 동적 등록을 마친 명단별 방문 검사 |
| `enrollment_light.csv`, `enrollment_unfinished.csv` | 첫 동작의 거리·조명별 등록과 표본을 모으지 못한 방향 |
| `registration_sequence.csv`, `registration_change.csv`, `registration_source.csv` | 중복 판정 시점에 따른 결과, 촬영이 처음 달라진 방향, 입력·실행 파일 지문 |
| `registration_continuation.csv`, `continuation_source.csv` | 연장한 같은 시도의 5초 이내 및 추가 완료, 정면 시점, 입력·실행 파일 지문 |
| `scenes.csv`, `scene_detail.csv`, `failure_phases.csv` | 등장인물·장면별 대조와 특징 확보 실패 단계 |
| `gallery_summary.csv`, `gallery_orders.csv`, `gallery_duplicates.csv` | 8명 등록과 재등록 시도 및 명단별 대조 |
| `gallery_scans.csv`, `gallery_causes.csv` | 두 판정의 일치 여부와 직접 대조에서 결론을 내리지 못한 사유 |
| `direct_summary.csv`, `mixed_summary.csv`, `repeat_summary.csv` | 직접 대조의 변화, 관측 도중 인물이 바뀐 시험, 순서를 바꾼 재실행 |
| `repeat_core_cells.csv`, `repeat_core_visits.csv`, `repeat_core_registrations.csv` | Apple·Android 기본 6종 재검사에 한해 첫 후보 실행과 역순 재실행을 대조한 주 명단의 18개 조건, 방문 및 등록 기록 |
| `repeat_scale_summary.csv`, `repeat_scale_mutual.csv` | 재검사한 인원별 명단, D·O 단독 등록의 양방향 대조 |

CSV는 `evidence.zip`에 묶여 있다. 비어 있는 선택 검사 파일은 생략한다. 실행한 범위는 `versions.csv`에서 확인한다. 명단에 없는 인물은 세 관측의 근거를 갖추고 명시적으로 거부한 경우만 성공이다. 동률, 판정 불가, 미완료와 명단 부재를 명시적 거부로 세지 않는다.
