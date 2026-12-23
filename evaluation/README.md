# 얼굴 평가와 성능 재현

이 폴더에는 이미지, 사용자 명단, 얼굴 벡터가 없다. 합성 시험은 코드의 경계 조건과 측정 도구를 검증한다. 현장 결과로 해석하지 않는다.

[기기용 측정 도구](device/README.md)에서 예시 이미지, 합성 깊이와 동의 기반 iPhone 시험 절차를 설명한다. [변경 전후 결과](../docs/results/identity-164.md)를 함께 확인한다.

[1080p RGB 시험](range/README.md)은 Mac, Android, iOS, Windows에서 같은 예시 사진으로 원본 화소 재검출과 다중 관측 비용을 비교한다. [실측 범위와 대조 결과](../docs/results/range-172.md)에 기기와 미검증 항목을 구분했다.

## 동의 기반 현장 시험

운영 자료에서 이름, 사번, 얼굴을 추출하지 않는다. 시험 목적과 기간에 별도로 동의한 참여자에게만 평가 전용 무작위 식별자를 부여한다. 한 실행은 기기·모델 해시·카메라 설정·판정 정책 한 조합만 사용한다. 시험 계획서에 기기와 모델, 마스크 지원 범위, 등록 인원, 허용 오인식률과 표본 수를 먼저 고정한다. 같은 사람과 동일 영상의 파생 프레임이 보정과 최종 평가 양쪽에 들어가지 않게 나눈다. 임계값을 재보정하면 새 검증 집합을 준비한다.

이 도구는 외부 시험 절차에서 수집한 가명 CSV를 로컬에서 읽는다. 앱의 일반 출석 기록에는 정답, 유사도, 원영상이 없다. 해당 기록으로 정확도를 환산할 수 없다. 원자료는 권한이 제한된 암호화된 저장소에 두고 Git에 넣지 않는다. 식별자 대응표는 시험자가 별도 보관하고 기한에 맞춰 폐기한다. 소집단 결과도 재식별 위험을 검토한다.

```sh
python evaluation/metrics.py --trials "$FP_TRIALS_CSV"
python evaluation/metrics.py --pairs "$FP_PAIRS_CSV" --target-fmr "$FP_TARGET_FMR" --trials "$FP_TRIALS_CSV"
pytest -q evaluation
```

### 1대1 비교 CSV

```csv
trial,split,probe,reference,score
```

- trial은 중복 없는 시험 ID다. probe와 reference는 참여자 ID이며 동일하면 본인 쌍이다. 모두 소문자 16진수 32자리 무작위 값이다. 각 비교에는 서로 다른 수집 시점의 샘플을 사용한다.
- split은 dev 또는 test다. score는 유한한 코사인 값이다. 두 집합에 각각 본인과 타인 비교가 있어야 한다. 개발 집합과 최종 검증에 같은 참여자의 ID를 쓰면 거부한다. ID를 임의로 바꿔 넣은 경우와 입력에 없는 전체 갤러리의 중복은 실험 설계에서 별도 통제한다.
- [NIST 1대1 검증 보고서](https://pages.nist.gov/frvt/reports/11/frvt_11_report.pdf)의 FMR과 FNMR 구분을 따른다. 점수가 기준 이상이면 일치다. dev의 허용 건수를 넘기는 첫 타인 동점 묶음을 모두 제외하고 나서 test의 FMR·FNMR·TAR을 계산한다. EER은 동점 묶음을 유지한 선형 보간 추정값이다. float64 기준을 단말에 자동 배포하지 않는다. 실제 단말의 수치 정밀도와 1대다 조건으로 다시 평가한다.

### 1대다 출석 CSV

```csv
trial,subject,gallery,condition,truth,faces,pad,rank1,decision,latency_ms,detect_ms,inference_ms,search_ms,memory_mb,cpu_pct,npu_pct,thermal
```

| 필드 | 의미 |
|---|---|
| trial, subject | 무작위 시험 ID와 평가 참여자 ID. 1대1 평가와 같은 가명 규칙 |
| gallery | 검색 대상의 실제 등록 인원. 인물별 템플릿 수는 별도 명세에 기록 |
| condition | normal, bright, dark, backlit, left, right, up, down, glasses, face_mask, near, far, multiple, other |
| truth | known은 출석 가능한 등록자, unknown은 미등록자. print, replay, mask3d, other_attack, multiple은 각각 별도 평가 |
| faces, pad | 탐지 개수 0, 1, 2+와 위조 판정 live, attack, skip |
| rank1 | 기준 적용 후 correct, wrong, none 또는 검색을 수행하지 못한 skip |
| decision | accept 또는 reject. 정책상 출석 불가, 중복 출석과 수동 처리는 시험 대상에서 분리 |
| 시간·자원 | latency_ms는 세션 시작부터 최종 판정까지. 나머지는 미측정 시 빈 칸. 사용률은 기기 전체 0~100%로 정규화. thermal은 nominal, fair, serious, critical 또는 빈 칸 |

[1대다 검색](https://pages.nist.gov/frvt/html/frvt1N.html)의 FPIR과 rank-1 FNIR은 검색이 실행된 사례를 분모로 둔다. 출석 FAR은 미등록자 중 승인 비율이다. 등록자 전체에 대해 거부(FRR), 타인으로 승인, 본인으로 승인(TAR)을 나눠 보고한다. 검출·품질 실패도 최종 거부에 포함한다. 특정 FAR에서의 TAR은 같은 고정 설정의 두 값을 함께 읽는다. 목표를 초과했다면 달성으로 표시할 수 없다.

[위조 방어 평가](https://pages.nist.gov/frvt/html/frvt_pad.html)는 매체별 APCER과 정상 참가자 BPCER 외에도 미판정률과 최종 위조 승인율을 함께 읽는다. 선행 단계를 건너뛴 승인은 unsafe_accept 항목에 남는다. P95는 가까운 상위 관측값을 쓴다. 표본 없는 비율은 null이다. 오류 0건이면 [정확 이항 상한](https://itl.nist.gov/div898/software/dataplot/refman2/auxillar/exacbino.htm)을 독립 시행 가정하에서만 표시한다. 동일 피험자의 반복 측정과 동일 영상에서 얻은 여러 점수는 독립성 근거가 될 수 없다.

## Mac에서 합성 측정

```bash
set -eu
out=$(mktemp -d)
for test in alignment gallery history; do
  swiftc -O ipad/Sources/FacePassCore/Engine.swift ipad/Lab/{TrialFlow,TrialRoster,TrialAttendance,LocalSync}.swift "evaluation/$test/main.swift" -o "$out/$test"
  "$out/$test"
done
```

- alignment는 1,080개 좌표 조합의 전처리만 비교한다. gallery는 등록자별 특징 3개를 쓴 정확 검색과 메모리 캐시, history는 30일 이력을 가진 합성 명단의 후속 출석 20회를 측정한다. history의 비교 기준은 41a7d70의 Swift 소스와 같은 측정 프로그램이다.
- embedding.cpp는 SFace와 ONNX Runtime의 macOS arm64 배포물에서 합성 RGB 한 종류를 처리한다. `ORT_INCLUDE`와 `ORT_LIB`에 검증한 동일 버전의 C++ 헤더 및 macOS 동적 라이브러리 폴더를 지정한다. 가중치는 `python3 ipad/Lab/prepare.py`로 해시를 검증한다.

```sh
clang++ -O3 -std=c++17 -Iipad/Lab -I"$ORT_INCLUDE" -L"$ORT_LIB" -Wl,-rpath,"$ORT_LIB" -lonnxruntime ipad/Lab/SFace.cpp evaluation/embedding.cpp -o "$out/embedding"
"$out/embedding" .local/lab/face_recognition_sface_2021dec_int8.onnx
```
