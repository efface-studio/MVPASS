# 회원 QR 판독 시험

회원 웹에서 쓰는 `facepass.member_codes.matrix`로 미발급 시험 코드만 만든다. 회원 계정, 실제 QR, 서명 키, 카메라 권한이나 운영 서버가 필요하지 않다. 저장소 루트에서 실행한다. [판독 결과와 한계](../../docs/results/qr-180.md)를 함께 확인한다.

## 같은 입력 만들기

API 개발용 Python 환경에서 실행한다. Pillow와 ReportLab 버전은 `api/requirements.txt`를 따른다. 장면 240개마다 VGA, HD, FHD의 밝기 평면을 별도 파일로 생성한다. 산출물을 Git에 추가하지 않는다.

```sh
OUT="$(mktemp -d)"
python evaluation/qr/generate.py "$OUT/frames"
```

## Apple Vision

Xcode가 설치된 Mac에서 실행한다. 실제 앱의 판독 함수를 사용하며, 센서와 자동 초점은 시험하지 않는다.

```sh
swiftc -O ipad/Sources/FacePassCore/*.swift ipad/FacePass/MemberScanner.swift \
  evaluation/qr/main.swift -o "$OUT/apple"
"$OUT/apple" "$OUT/frames" > "$OUT/apple.tsv"
```

## Android ML Kit

Android 빌드 환경과 테스트 에뮬레이터를 사용한다. `ANDROID_SERIAL`은 시험용 에뮬레이터의 일련번호로 지정한다. 아래 초기화 스크립트는 별도 패키지의 Debug 빌드에만 계측 코드를 포함한다. 배포용 빌드에는 사용하지 않는다.

```sh
(cd android && ./gradlew -I ../evaluation/qr/replay.gradle assembleDebug)
PKG=studio.efface.facepass.qrreplay
APK=android/app/build/outputs/apk/debug
grep -Fq "\"applicationId\": \"$PKG\"" "$APK/output-metadata.json" || exit 1
adb -s "${ANDROID_SERIAL:?}" install -r "$APK/app-debug.apk"
adb -s "$ANDROID_SERIAL" shell run-as "$PKG" mkdir -p files/qr
COPYFILE_DISABLE=1 tar -C "$OUT/frames" -cf - . | \
  adb -s "$ANDROID_SERIAL" shell -T "run-as $PKG tar -xf - -C files/qr"
adb -s "$ANDROID_SERIAL" shell am instrument -w "$PKG/studio.efface.facepass.Replay"
adb -s "$ANDROID_SERIAL" exec-out run-as "$PKG" cat files/report.tsv > "$OUT/android.tsv"
```

계측 결과에 `complete`가 있어야 한다. 이 시험에서는 NV21의 색차를 중립으로 채우고 실제 앱과 같은 QR 전용 판독기에 넘긴다. Android와 Apple은 VGA 원본만 읽는 대조군과 재시도가 허용된 세 가지 해상도로 총 960행씩 기록한다.

## Windows 앱의 .NET 판독기

.NET 10 환경에서 실행한다. Windows 카메라나 미리보기 없이 BGRA 프레임을 전달한다. 같은 실행에서 기존 HD 단일 판독 방식과 새 HD, FHD 판독 방식을 비교한다.

```sh
dotnet restore windows/MovePass.slnx --locked-mode
dotnet build windows/MovePass.Checks -c Release --no-restore
dotnet run --project windows/MovePass.Checks -c Release --no-build -- \
  --qr-replay "$OUT/frames" > "$OUT/windows.tsv"
```

## 결과 확인

```sh
python evaluation/qr/report.py "$OUT/frames/cases.tsv" \
  "$OUT/apple.tsv" "$OUT/android.tsv" "$OUT/windows.tsv" > "$OUT/report.json"
```

입력별로 `장면 식별자 / 해상도 / read·none·wrong / 소요 시간(μs)`을 기록한다. 앱이 반환한 값은 기대값과 전체가 일치해야 성공이다. 판독값과 QR 이미지는 보고서에 기록하지 않는다. Apple과 Android의 `old`는 같은 VGA 입력에서 추가 처리를 끈 값이다. Windows의 `old`는 HD에서 한 코드만 고르던 이전 판독기다. 누락, 중복, 알 수 없는 장면, 새 판독기의 잘못된 코드 선택이나 거부 실패가 있으면 집계 명령이 실패한다. 읽은 장면 수, 놓친 장면, 실행 환경, 평균과 P95를 함께 비교한다. 발급·만료·한 번만 사용·기관 분리 등 서버 규칙은 API 테스트에서 별도로 확인한다.

## 연속 판독

[휴대폰을 움직이는 시험 결과](../../docs/results/qr-184.md)에는 144개의 유효한 QR과 36개의 거부 사례가 들어 있다. 시나리오마다 같은 미발급 QR을 12번 배치한다. 비어 있는 새 작업 경로에 생성한다.

```sh
OUT="$(mktemp -d)"
python evaluation/qr/motion.py generate "$OUT/frames"
```

위 Apple, Android, Windows 절차에서 같은 `OUT`을 사용한다. 세 판독기는 입력 표에 세 번째 열이 있으면 기본적으로 FHD 연속 시험을 실행한다. 입력 표의 `retry`와 `raw`는 각각 일반 보정 시점과 그 사이 프레임을 뜻한다. 직전 후보의 확인용 보정 여부는 앱의 판정 코드가 결정한다. Windows에서는 자체 보정 방식을 유지한다. 각 묶음의 첫 프레임은 새 방문으로 처리한다.

```sh
python evaluation/qr/motion.py report "$OUT/apple.tsv" "$OUT/android.tsv" \
  "$OUT/windows.tsv" > "$OUT/motion.json"
```

출력 행의 네 번째 열은 판독 시간, 다섯 번째는 연속 확인을 거친 결과다. 집계는 같은 코드가 연속 판독되기 전의 제출, 거부 대상의 선택, 예상한 회원 값과의 불일치, 순서 변경, 보정 주기의 불일치, 중복과 누락을 오류로 처리한다. `without_confirmation`은 같은 실행에서 확인 조건을 적용하기 전의 판독 결과다. 첫 판독 횟수의 분모에 끝까지 읽지 못한 경우도 포함한다. 판독과 제출 가능 여부만 검사하며 운영 API에 요청하지 않는다.

## Windows에서 작은 QR을 연속으로 읽는 시험

[정지·이동 비교 결과](../../docs/results/qr-188.md)는 .NET 10의 같은 검사 프로그램으로 두 판독기를 실행한 결과다. 이전 판독기는 0.6.1에 포함된 코드를 쓴다. 임시 폴더에서 이전 판독기의 검사 진입점과 입력 형식만 최신 버전으로 맞춘다. 다음 블록은 저장소 루트에서 Bash로 실행한다.

```bash
set -eo pipefail
OUT="$(mktemp -d)"
mkdir -p "$OUT/base"
git archive 9cc7917 windows | tar -x -C "$OUT/base"
cp windows/MovePass.Checks/{Program,QrReplay}.cs "$OUT/base/windows/MovePass.Checks/"
for root in "$OUT/base" "$PWD"; do
  dotnet restore "$root/windows/MovePass.Checks" --locked-mode
  dotnet build "$root/windows/MovePass.Checks" --no-restore -c Release
done
runner=windows/MovePass.Checks/bin/Release/net10.0/MovePass.Checks.dll
replay_pair() {
  local flag="$1" folder="$2"
  dotnet "$OUT/base/$runner" "$flag" "$folder" > "$folder/before.tsv"
  dotnet "$runner" "$flag" "$folder" > "$folder/after.tsv"
}
for sample in original other; do
  variant=()
  if [[ "$sample" == other ]]; then variant=(--alternate); fi
  still="$OUT/$sample-static"
  python evaluation/qr/generate.py "$still" "${variant[@]}"
  replay_pair --qr-hold "$still"
  python evaluation/qr/held.py "$still/cases.tsv" "$still/before.tsv" \
    "$still/after.tsv" > "$still/summary.json"
  for size in hd fhd; do
    dims=()
    command=--qr-replay
    if [[ "$size" == hd ]]; then dims=(--hd); command=--qr-motion-hd; fi
    moving="$OUT/$sample-$size"
    python evaluation/qr/motion.py generate "$moving" "${variant[@]}" "${dims[@]}"
    replay_pair "$command" "$moving"
    python evaluation/qr/motion.py compare-windows "$moving/before.tsv" \
      "$moving/after.tsv" "${dims[@]}" > "$moving/summary.json"
  done
done
```

정지 시험은 같은 장면을 네 번 입력하고, 이동 시험은 위치와 기울기 등이 변하는 12프레임을 입력한다. 시간 간격은 판독 시작 시각 기준 133~134ms로 모의한다. 일련의 입력마다 새 판독기를 만든다. 유효한 두 판독이 연속 일치해 처음 선택된 시점을 센다. `--alternate`는 다른 난수 시드로 만든 QR, 위치, 배경을 사용하며 정지 시험에서는 크기와 각도도 바꾼다.

`lost`는 이전에 선택할 수 있었으나 이번엔 끝까지 선택하지 못한 장면 수, `later`는 양쪽에서 선택했으나 이번에 더 늦게 선택한 장면 수다. 하나라도 누락되면 비교 명령은 집계를 출력한 뒤 실패한다. 결과에는 화면과 토큰을 넣지 않는다.

## 모바일 HD 이동 비교

[720p 결과 및 한계](../../docs/results/qr-190.md)를 재현할 때는 입력 폴더를 매번 새로 만든다.
`motion.py generate "$OUT/frames" --hd`로 생성하고 독립 표본은 끝에 `--alternate`도 붙인다.
Apple은 `"$OUT/apple" "$OUT/frames" --hd`로 실행한다. Android는 위 절차대로
복사한 뒤 `adb -s "$ANDROID_SERIAL" shell am instrument -w -e hd true "$PKG/studio.efface.facepass.Replay"`로 실행한다.
입력, 새로 빌드한 계측 도구, 기기는 고정하고 앱의 판독 코드만 바꿔 두 번 측정한다.
각 판독기와 표본에 대해 다음 명령으로 비교한다. 1080p에서는 모든 단계에서 HD 옵션을 뺀다.

```sh
python evaluation/qr/motion.py compare-mobile "$OUT/before.tsv" "$OUT/after.tsv" --hd
```

이동 시험은 QR 후보를 두 번 확인한 결과를 사용한다. 다른 입력 크기의 파일이 섞이거나
거부군이 통과하거나 이전에 읽은 QR을 한 건이라도 놓치면 비교 명령이 실패한다.
