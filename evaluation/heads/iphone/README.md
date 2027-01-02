# iPhone에서 합성 얼굴 판독 재현하기

이 측정은 동일한 JPEG를 같은 iPhone에서 두 차례 처리한다. 한 실행에 기존 방식과 후보가 모두 들어간다. 기기에서 소요된 연산 시간과 출력의 차이를 비교할 수 있다. 실제 카메라의 렌즈·노출·심도·프레임 전송·위변조 방어·출석 처리 시간은 별도 실측이 필요하다.

## 준비

- [3D 장면 준비 방법](../README.md)에 따라 여섯 조건의 `core`를 만든다. 각 조건에서 등록 입력과 대조 입력을 합해 400장이 필요하다.
- 같은 문서의 Apple 준비 절차에 따라 `.local/lab`과 `.local/motion`의 모델, 사용권 문서, iOS용 ONNX Runtime을 준비한다.
- Xcode가 선택된 Mac에서 프로젝트의 Python 가상환경을 활성화한다. 저장소 최상위에서 실행한다. 결과 디렉터리는 매번 새로 만든다.

```sh
export PYTHONPATH="$PWD/evaluation:$PWD/evaluation/heads"
out=$(mktemp -d)
bundle="$out/MovePassReplay.app"
bash evaluation/heads/iphone/build.sh "$bundle" hd fhd five fast upright wide
```

`build.sh`는 별도 앱을 서명 전 상태로 만든다. 권한이 있는 개발 팀의 개발용 프로비저닝 프로파일과 인증서로 `studio.efface.facepass.headreplay`만 서명해 테스트 기기에 설치한다. 앱, 입력 이미지, 개인 인증서와 측정 기록은 저장소 밖에 둔다. 무브패스와 무브페이스의 번들, 키체인과 회원 DB를 사용하지 않는다.

## 추가 개발 자료

한 번의 빌드에는 한 종류의 자료만 넣는다. 프로필 이름은 모든 옵션 뒤에 지정한다. 입력 경로 바로 아래에 `third-hd`나 `scale-fhd` 같은 폴더가 있어야 한다. 두 실험 모두 이미 공개된 개발 자료를 사용한다.

```sh
third="$out/third/MovePassReplay.app"
scale="$out/scale/MovePassReplay.app"
bash evaluation/heads/iphone/build.sh "$third" --study third --inputs "$third_inputs" hd fhd five fast upright wide
bash evaluation/heads/iphone/build.sh "$scale" --study scale --inputs "$scale_inputs" hd fhd wide
```

- `third`는 카메라별 180장으로, 여섯 조건에서 등록 시도 72건과 주 명단 대조 240건을 구분한다.
- `scale`은 카메라별 291장이다. 세 조건의 방문 216건에 각각 117개 명단을 적용한다. 순차 등록·역순 등록, 한 명씩 등록한 명단과 진단용 조합을 포함해 25,272회다. 임의로 묶은 명단을 실제 등록 성공으로 세지 않는다.
- `--candidate-first`를 사용하면 두 방식의 순서와 카메라 파일 처리 순서가 함께 바뀐다. 한 카메라 안에서는 등록 순서, 방문 순서, 각 방문의 노출 순서를 유지한다.
- 분석 명령의 마지막 두 경로를 각 빌드와 해당 입력 경로로 바꾼다. 시험 종류, 입력 파일 지문, 실제 처리 순서와 두 방식의 명단이 일치해야 한다. 개발 중 프로필 하나만 넣은 확인용 빌드로는 전체 결과를 발행할 수 없다.

## 측정

측정 앱은 모델을 열기 전에 ONNX Runtime의 진단 정보 전송을 비활성화한다. 설정이 실패하면 측정을 시작하지 않는다. 두 방식은 같은 런타임 환경을 유지하며, 이 초기화 시간은 `elapsed_ms`에 포함하지 않는다. 빌드가 달라지면 같은 앱에서 두 순서를 새로 측정해 비교한다.

1. 무브패스 측정을 열고 ‘개선 후보 먼저 측정’을 끈 뒤 ‘측정 시작’을 누른다. 화면을 전면에 유지한다.
2. 완료 후 기기가 식으면 ‘개선 후보 먼저 측정’을 켜고 같은 절차를 반복한다. 개발 도구에서 실행하면 `--run-replay`로 시작하고 두 번째 실행에 `--candidate-first`를 추가할 수 있다.
3. 앱은 측정 내내 전면에 있었는지 확인한 뒤 결과를 `Documents/run-*`로 옮긴다. 측정 앱의 데이터 컨테이너에서 각 디렉터리를 별도로 복사한다. `.partial-*`은 저장 중이거나 중단된 기록이므로 이름을 변경해 분석에 쓰지 않는다. 완료된 한 디렉터리 안의 `run.json`, `before.tsv`, `after.tsv`만 한 쌍으로 사용한다.

```sh
python evaluation/heads/audit_replay.py "$run" "$bundle" .local/heads/inputs > "$out/report.json"
```

`run`에는 복사한 디렉터리의 경로를 지정하고, `bundle`에는 측정한 앱의 실행 파일과 `Inputs`가 그대로 있는 번들을 지정한다. 두 번째 절차에서는 출력 파일명도 바꾼다.

분석 도구는 원본 렌더링의 지문을 확인하고, 번들 안의 카메라별 일정과 JPEG를 원본과 바이트 단위로 비교한다. 정적 재생에는 깊이 격자 파일을 담지 않는다. 누락·추가·변경된 입력, 심볼릭 링크로 바뀐 입력, 비어 있는 실행 파일 또는 임시 기록을 발견하면 분석을 중지한다. 앱 식별자와 빌드 표식은 기록을 짝지을 때만 쓰며 서명과 기기 무결성은 별도 검증이 필요하다.

## 해석

- 고정 명단에서는 6가지 카메라 조건과 3개 집단을 각각 집계한다. 회원은 올바른 본인 선택만, 미등록자와 등록 보류자는 명시적 거부만 성공에 넣는다. 판단 보류와 미완료는 별도로 남긴다.
- 보조 명단은 동일한 장면에서 등록자 구성을 바꾼 반복 비교다. 두 번의 실행과 명단 조합 수를 독립적인 사람 수로 합산하지 않는다. 오선택은 단 한 건이라도 배포를 중지할 사유다.
- `unsafe_choices` 또는 `below_minimum`이 있으면 결과를 기록하고 종료 코드 2를 반환한다. 누락과 잘못된 자료는 오류로 처리한다. `missed`가 남으면 목표인 100%에 미달했다. 종료 코드 0이어도 독립 자료와 실물 시험을 통과한 것으로 해석하지 않는다. `release_authorized`는 항상 false다.
- `elapsed_ms`는 해당 방식의 전체 묶음 처리 시간이다. 세 장의 개별 처리 시간을 더한 값도 카메라 앞에서 본인이 확인되기까지 걸리는 시간과는 다르다.
