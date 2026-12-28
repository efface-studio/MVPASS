# 홈페이지의 모의 얼굴 일치율 재측정

2026년 12월 28일, Apple M2 Pro·macOS 27.2.1에서 [무브패스 iOS 판정 코드](https://github.com/efface-studio/MVPASS/tree/fd90891ead9410f3edb758e260730a6106af78ff/evaluation/device)를 사용했다. 기기의 카메라와 운영 회원 자료는 사용하지 않았다.

## 같은 얼굴을 연속 영상으로 비교

예시 얼굴 하나를 크기 7종, 위치 30곳, 좌우 반전 여부 2종으로 바꾸고 합성 깊이 정보를 더했다. 영상 해상도는 1080×1920, 깊이 지도는 360×640이다. Vision, SFace와 앱의 판정 코드를 사용했다. 10Hz로 입력을 공급하며 시도당 최대 20프레임, 최대 2초까지 관찰했다. 측정 전 준비 시도와 대조 입력은 분모에서 제외했다. 유효 입력을 얻지 못한 시도는 실패로 포함했다.

| 입력 조건 | 영상 시작 후 2초 안에 일치 | 비율 |
|---|---:|---:|
| 전체 | 419/420 | 99.8% |
| 목표 폭 160, 132, 108, 93, 92, 90px | 각각 60/60 | 각각 100% |
| 목표 폭 88px | 59/60 | 98.3% |
| 전체 중 관측된 최대 얼굴 폭이 93px 이하 | 44/45 | 97.8% |

목표 폭과 실제 검출 폭은 다르다. 마지막 행은 전체에 포함된 부분집합이다. 반전하지 않은 88px, 위치 14에서 깊이 표본이 부족해 일치 여부를 판정하지 못했다.

| 일치한 419회 기준 | 평균 | P95 |
|---|---:|---:|
| 영상 시작부터 판정까지 | 699ms | 757ms |
| 첫 유효 표본부터 판정까지 | 438ms | 448ms |

등록 목록은 32자리를 사용했다. 한 자리에는 동일한 참조 벡터를 5회 채웠고 나머지 자리는 인공 벡터다. 동일인의 새로운 촬영본이나 독립적인 420명의 시험 결과가 아니다. 기기별 카메라 처리 시간, 2m 거리에서의 인증률, 실제 사용자의 인식률과 타인 오인증률은 미검증이다.

## 대조 입력

두 묶음에서 같은 대조 조건 22개를 각각 한 번씩 실행했다. 아래 수치는 실제 타인, 인쇄 사진, 영상 재생에 대한 차단율을 의미하지 않는다.

| 조건 | 승인 | 결과 |
|---|---:|---|
| 참조 얼굴을 뺀 목록 | 0/8 | 미등록 |
| 참조 벡터를 두 자리에 넣은 목록 | 0/8 | 판정 보류 |
| 평면과 깊이 누락 | 0/16 | 표본 부족 |
| 기울어진 면, 돌기, 원통형 면 | 0/12 | 표본 부족 |

## 별도 단일 프레임 시험

1440×1920 입력에서 폭별로 위치 30곳과 반전 2종을 3회씩 반복했다. 132px에서 특징 추출은 [기존 시험](identity-164.md) 177/180회에서 이번 180/180회로 바뀌었다. 폭 260, 160, 108, 92px도 각각 180/180회였고, 75, 55px는 각각 0/180회였다. 이 수치는 특징 추출 단계만 평가한다.

## 재현 방법

위 링크의 커밋에서 평가 도구의 안내에 따라 SFace 모델과 ONNX Runtime을 준비한다. ORT_LIB는 macOS arm64용 라이브러리 폴더다. 출력물은 임시 디렉터리에만 저장한다.

```sh
set -eu
out=$(mktemp -d)
for k in 1 2 3; do
  bash evaluation/device/mac.sh "$PWD" after "$ORT_LIB" > "$out/after-$k.json"
done
for batch in even odd; do
  bash evaluation/device/mac.sh "$PWD" after "$ORT_LIB" "$batch" small > "$out/seq-$batch.json"
done
PYTHONPATH=evaluation python3 - "$out" <<'PY'
import json, sys
from pathlib import Path
import capture_report as c, sequence_report as s
folder = Path(sys.argv[1])
def load(name):
    return json.loads((folder / name).read_text())
print(c.aggregate([load(f"after-{k}.json") for k in (1,2,3)], "after")["width_px"])
runs = [load(f"seq-{batch}.json") for batch in ("even","odd")]
rows = s.load_runs(runs, "after", s.SMALL_KIND)
print(s.aggregate(runs, rows))
print(s.summarize([r for r in rows if r["control"]=="target" and r["measured"] and r["width_max"]<=93]))
PY
```
