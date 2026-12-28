# iPhone 얼굴 등록 속도와 촬영 실패 후 재시도

2026년 12월 24일 · MovePass 0.5.8 · 빌드 27 `ed05b80` → 빌드 28 `a8b4649` · [기기 시험 절차](../../evaluation/device/README.md)

## 모의 촬영 결과

5초 길이의 동일한 합성 입력 1,152개를 두 빌드의 등록 코드에 넣었다. 정면과 좌우, 위아래에서 각각 세 프레임을 확보하고 최종 표본 다섯 개가 검사를 통과해야 완료로 셌다. 첫 입력 프레임을 0초로 삼았다.

| 항목 | 빌드 27 | 빌드 28 |
|---|---:|---:|
| 5초 이내 촬영 완료 | 849/1,152 (73.70%) | 1,143/1,152 (99.22%) |
| 정면 수집 완료 평균 | 486ms | 217ms |
| 촬영 완료 평균 | 2.90초 | 2.58초 |
| 촬영 완료 P95 | 4.00초 | 3.40초 |

정면 시간은 전체 입력, 촬영 시간은 각 빌드에서 완료된 입력을 기준으로 계산했다. P95는 오름차순으로 정렬한 뒤 건수의 95%를 올림한 순번의 값이다.

| 좌우 회전 폭 | 상하 회전 폭 | 빌드 27 | 빌드 28 |
|---:|---:|---:|---:|
| 12° | 6° | 1/288 | 279/288 |
| 16° | 8° | 272/288 | 288/288 |
| 22° | 11° | 288/288 | 288/288 |
| 29° | 15° | 288/288 | 288/288 |

빌드 28에서 끝나지 않은 9건은 모두 가장 작은 회전에서 아래쪽 표본이 부족했다. 7건은 두 장, 2건은 한 장만 확보해 저장할 수 없었다. 앱에서는 한 사람이 계속 촬영 중이면 5초 이후에도 부족한 방향만 이어서 수집한다.

### 입력과 한계

- 눈 사이 간격 45·60·84·105px, 회전 크기 네 쌍, 초당 12·20·30프레임, 한 바퀴 2.0·2.8·3.6초, 양방향, 네 가지 시작 조건을 조합했다. 눈 사이 간격은 얼굴 전체 폭과 다르다.
- 특징점 다섯 개의 3차원 투영과 깊이 지도를 사용했다. 고개가 처음부터 기울어져 있거나 위치가 조금씩 변하는 상황과 13프레임마다 한 번씩 깊이 정보가 빠지는 상황을 포함했다.
- 같은 합성 특징 벡터를 반환하므로 위 시간은 입력 영상의 시간축에서 집계한 값이다. 카메라 준비, 실제 얼굴 검출 및 특징 추출 연산, 통신과 저장 지연은 측정하지 않았다.
- **실제 사람의 5초 이내 등록 완료율, 거리별 인식률, 오인증률, 위조 방지 성능은 미검증이다.** 실제 기기에서는 완료 화면의 첫 얼굴 감지부터 저장까지 걸린 시간과 정면·회전·저장 구간을 기록하고, 미완료 건수도 함께 집계한다.

## 중복 판정과 재시도

기존 명단과 겹치는 프레임의 개수와 위치를 바꾼 합성 벡터 시험 360건을 실행했다. ‘완료’는 저장할 수 있는 표본을 얻었다는 뜻이다. 시험에서 회원 정보나 얼굴을 실제로 저장하지 않았다.

| 조건 | 빌드 27 | 빌드 28 |
|---|---:|---:|
| 충돌 없음 또는 약한 단일 충돌 | 80건 완료 | 80건 완료 |
| 한 프레임이 여러 각도와 겹침, 두 프레임 또는 두 방향의 일시적 충돌, 강한 단일 충돌 | 160건 중단 | 160건에서 해당 표본 제외 후 완료 |
| 동일한 기존 회원으로 일관되게 판정 | 40건 유사 안내 | 40건 중복 안내 |
| 한 방향에서 계속 충돌하거나 후보가 동점 | 80건 유사 안내 | 80건 저장 보류 |

모의 카메라와 로그인 응답을 연결한 iPhone 시뮬레이터에서 화면 시험 5건을 통과했다. 회원 확인과 두 동의 후 실패한 표본을 버리고 **다시하기**로 재촬영하는 경로, 촬영 중 재시작, 기존 12초 제한을 지난 출석 재시도, 중복 안내, 큰 글씨와 영어 표시를 확인했다. 별도 상태 시험에서 10분간 계속 한 사람이 보인 경우와 90초간 자리를 비운 경우, 권한 만료와 회원 교체를 구분했다.

별도 시험 DB에서 `api/tests/test_face_trial.py` 7건을 통과했다. 재시도 시 명단을 세 번 갱신한 뒤 기존 회원 확인으로 등록할 수 있었다. 관리자 권한만 갱신한 경우에도 회원 확인은 유지됐고, 교체 전의 관리자 권한과 저장에 이미 사용한 권한은 거부됐다.

iPhone 17 Pro에 서명한 빌드 28을 설치하고 실행해 기기 연결을 확인했다. 실기기에서 사람을 대상으로 하는 반복 촬영은 별도로 진행해야 한다.

## 모의 시험 재현

저장소 루트에서 Bash 또는 zsh로 실행한다. 같은 시험 코드를 사용하고 등록 로직만 바꾼다.

```bash
work=$(mktemp -d)
git archive ed05b80 ipad/Sources/FacePassCore/Engine.swift ipad/Lab/TrialFlow.swift ipad/Lab/TrialAttendance.swift ipad/Pilot/CircularEnrollment.swift | tar -x -C "$work"
for build in 27 28; do
  src=ipad
  flags=(-O)
  if [[ $build == 27 ]]; then
    src="$work/ipad"
    flags=(-O -D ENROLLMENT_BASELINE)
  fi
  core=("$src/Sources/FacePassCore/Engine.swift" "$src/Lab/TrialFlow.swift" "$src/Lab/TrialAttendance.swift" "$src/Pilot/CircularEnrollment.swift")
  swiftc "${flags[@]}" "${core[@]}" ipad/PilotTests/Projection/main.swift -o "$work/frames$build"
  "$work/frames$build" --five-seconds > "$work/$build.txt"
  swiftc "${flags[@]}" "${core[@]}" ipad/PilotTests/main.swift -o "$work/logic$build"
  "$work/logic$build" --conflicts
done
swiftc -O ipad/Pilot/EnrollmentSession.swift ipad/PilotTests/Session/main.swift -o "$work/session"
"$work/session"
python3 - "$work" <<'PY'
from math import ceil
from pathlib import Path
from statistics import mean
import sys

for build in (27, 28):
    rows = [s.split() for s in (Path(sys.argv[1]) / f"{build}.txt").read_text().splitlines()]
    times = sorted(int(r[7]) for r in rows if 0 < int(r[7]) <= 5000)
    print(build, len(times), len(rows), mean(int(r[6]) for r in rows),
          mean(times), times[ceil(len(times) * 0.95) - 1])
    for yaw in (12, 16, 22, 29):
        print(yaw, sum(int(r[1]) == yaw and 0 < int(r[7]) <= 5000 for r in rows))
PY
```
