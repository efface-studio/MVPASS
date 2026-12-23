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

위 Apple, Android, Windows 절차에서 같은 `OUT`을 사용한다. 세 판독기는 입력 표에 세 번째 열이 있으면 FHD 연속 시험만 실행한다. 입력 표의 `retry`와 `raw`는 각각 일반 보정 시점과 그 사이 프레임을 뜻한다. 직전 후보의 확인용 보정 여부는 앱의 판정 코드가 결정한다. Windows에서는 자체 보정 방식을 유지한다. 각 묶음의 첫 프레임은 새 방문으로 처리한다.

```sh
python evaluation/qr/motion.py report "$OUT/apple.tsv" "$OUT/android.tsv" \
  "$OUT/windows.tsv" > "$OUT/motion.json"
```

출력 행의 네 번째 열은 판독 시간, 다섯 번째는 연속 확인을 거친 결과다. 집계는 같은 코드가 연속 판독되기 전의 제출, 거부 대상의 선택, 예상한 회원 값과의 불일치, 순서 변경, 보정 주기의 불일치, 중복과 누락을 오류로 처리한다. `without_confirmation`은 같은 실행에서 확인 조건을 적용하기 전의 판독 결과다. 첫 판독 횟수의 분모에 끝까지 읽지 못한 경우도 포함한다. 판독과 제출 가능 여부만 검사하며 운영 API에 요청하지 않는다.
