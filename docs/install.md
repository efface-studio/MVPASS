# 키오스크 앱 설치와 배포

## 기관에서 링크를 발급하는 방법

1. 기관 관리자 웹의 **키오스크 → 앱 다운로드**를 엽니다. 기관 관리자와 해당 사업장 관리자가 사용할 수 있습니다. 조회 전용 계정에는 발급 기능이 없습니다.
2. 운영체제를 선택하고 기기 요구 사항, 버전과 파일 크기를 확인합니다. 발급 시간은 15분, 1시간, 24시간 중에서 선택합니다. 기본은 1시간입니다.
3. **설치 링크 발급**을 누릅니다. 설치할 기기에 링크를 전달하거나 QR을 스캔합니다. 설치 기기에서 관리자 계정에 로그인할 필요가 없습니다. 링크를 가진 누구나 유효 시간 동안 해당 설치 파일을 받을 수 있으므로 설치 담당자에게만 전달하세요.
4. 설치 후 **단말 등록**에서 사업장, 용도, 운영체제를 지정하고 발급한 일회용 연결 정보를 앱에 넣습니다. 설치 링크에는 회원 정보나 단말 연결 키가 포함되지 않습니다.
5. **사용 중인 링크**에서 QR을 다시 보거나 링크를 회수합니다. 회수하면 새 다운로드와 이어받기가 차단됩니다. 전송이 시작된 파일, 이미 받은 파일과 연결된 단말에는 영향을 주지 않습니다. 분실한 기기는 키오스크 상세 화면에서 사용을 중지하고 원격 폐기를 요청하세요.

다운로드 요청 횟수는 파일 전송을 시작한 횟수입니다. 설치 성공 여부는 단말에서 확인하고 관리자 화면의 마지막 통신과 앱 버전으로 확인합니다. 새 패키지가 등록되면 이전 파일에 묶인 링크는 더 이상 사용할 수 없습니다. 기관·사업장 중지, 발급자 권한 상실, 키오스크 기능 해제, 기관 로그인 초기화 시에도 접근을 다시 검사합니다.

## 기기별 지원 범위

| 대상 | 설치 파일 | 조건 |
|---|---|---|
| Android | APK | Android 10 이상, arm64-v8a 또는 x86_64. 하드웨어로 보호하는 Android Keystore가 필요합니다. 기관의 앱 설치 정책과 배포 인증서 지문을 확인하세요. |
| Windows | ZIP | Windows 10 버전 2004 이상 x64. 압축을 풀고 MVPASS.exe를 실행합니다. 현재 게시자 서명은 없습니다. 기관의 보안 정책이 허용하는 경우에만 설치하세요. [단말 운영 안내](windows-kiosk.md) |
| iOS·iPadOS | 등록 기기용 IPA | iOS·iPadOS 16 이상, Secure Enclave 지원 기기. 해당 기관의 승인된 기기만 포함한 Ad Hoc 내보내기 파일이 필요합니다. 준비된 파일이 있는 기관에서만 버튼이 활성화됩니다. |

단말 앱은 스토어에 업로드하지 않습니다. iOS의 임의 기기에 설치할 수 있는 공개 링크를 제공하지 않습니다. 사용 가능한 기기, 서명과 설치 정책은 각 플랫폼을 따릅니다.

## 연결이 되지 않을 때

- 연결 정보는 관리자 웹에서 발급한 뒤 10분 동안 한 번 사용할 수 있습니다. 설치 링크의 만료 시각과 다릅니다. 연결 중 앱을 전환하면 입력 내용이 지워집니다.
- **기기 보안 키를 사용할 수 없습니다**가 보이면 Android 하드웨어 지원 Keystore 또는 iPhone·iPad의 Secure Enclave를 쓸 수 있는 기기인지 확인하세요. 보안 키가 지원되지 않는 가상 기기에서는 연결할 수 없습니다.
- **단말을 연결할 수 없습니다**가 보이면 인터넷 연결과 기기 시각을 확인하고, 관리자 웹의 키오스크 상태를 확인한 뒤 유효한 연결 정보를 붙여 넣으세요.

## 운영자용 패키지 등록

저장소 루트에서 API와 같은 Python 의존성을 사용합니다. 운영 API와 같은 서명 키로 발급한 목록만 유효합니다. 서버에는 웹 업로드 기능이 없습니다. 빌드 출처와 버전을 운영자가 먼저 확인한 뒤 신뢰할 수 있는 Mac에서 실행합니다.

```sh
export PYTHONPATH="$PWD/api"
export MVPASS_SECRETS_DIR="$HOME/Library/Application Support/MovePass/Production"
SIGNING="$HOME/Library/Application Support/MovePass/Signing"
```

### Android

JDK 17과 Android SDK Build Tools 35.0.0이 필요합니다. 최초 구축 때 서명 자료가 전혀 없는 경우에만 `python ops/mvpass/release_apps.py init-android --keys "$SIGNING"`으로 생성합니다. 기존 앱 업데이트에는 동일한 키가 필요합니다. 키와 암호 파일을 저장소와 설치 파일에 넣지 말고 안전한 별도 위치에 백업하세요.

```sh
(cd android && ./gradlew --no-daemon testReleaseUnitTest assembleRelease lintRelease)
python ops/mvpass/release_apps.py android \
  android/app/build/outputs/apk/release/app-release-unsigned.apk \
  --tools "$ANDROID_HOME/build-tools/35.0.0" --keys "$SIGNING"
```

서명 전후 정렬, 앱 식별자와 버전, 대상 아키텍처, 릴리스 여부, 서명과 인증서 지문을 확인합니다. [Android apksigner 안내](https://developer.android.com/tools/apksigner)

### Windows

새 배포마다 `windows/Directory.Build.props`에서 `Version`과 `MovePassPackageBuild`를 올린 다음 [Windows 빌드](windows-kiosk.md)를 완료합니다. 설치할 .NET 런타임과 일치하는 NuGet 캐시 및 [Apache 2.0 원문](https://www.apache.org/licenses/LICENSE-2.0.txt)을 사용합니다. 아래 런타임 버전은 현재 릴리스 예시입니다.

```sh
python ops/mvpass/release_apps.py windows \
  windows/MovePass.Kiosk/bin/publish/MVPASS.exe \
  --license "$APACHE_LICENSE_PATH" --nuget "$NUGET_PACKAGES" --runtime 10.0.16
```

x64 실행 파일과 프로젝트 버전을 확인하고 런타임 및 ZXing.Net 라이선스와 사용 안내를 함께 압축합니다. 파일 무결성은 서명된 배포 목록과 SHA-256으로 확인합니다. Windows 게시자 인증이 필요한 기관에는 Authenticode 서명 전까지 배포하지 마세요.

### iPhone과 iPad

1. Apple Developer에서 `studio.efface.facepass` 앱 ID와 배포 인증서를 준비하고 동의를 받은 대상 기기의 UDID를 등록합니다. [Apple Ad Hoc 프로필 안내](https://developer.apple.com/help/account/provisioning-profiles/create-an-ad-hoc-provisioning-profile/)
2. 해당 기관의 대상 기기만 선택한 프로필을 생성합니다. 프로필에 다른 기관의 기기 번호가 들어가지 않도록 기관별로 별도 내보냅니다. 기기 목록 파일은 저장소 밖에 한 줄에 UDID 하나씩 보관합니다.
3. Xcode에서 `ipad/FacePass.xcodeproj`의 FacePass 스킴으로 Release 아카이브를 만들고 Release Testing으로 내보냅니다. 배포 목적지는 로컬 내보내기입니다. 실험용 FacePassLab과 디버그 파일은 등록할 수 없습니다.
4. 서비스 운영자 화면에서 대상 기관의 UUID를 확인합니다. 기기 목록과 IPA가 같은 기관에 속하는지 확인한 뒤 등록합니다.

```sh
python ops/mvpass/release_apps.py ios "$IPA_FILE" \
  --organization "$ORG_ID" --devices "$APPROVED_DEVICE_FILE"
```

앱 서명, 배포 인증서, 번들 ID, 기기 목록과 유효 기간을 검사합니다. 승인한 기관별 폴더에서만 검색하며 서명이 만료되면 자동으로 발급이 중지됩니다. Safari용 설치 명세와 IPA에는 별도 단기 권한이 사용됩니다. 등록 기기 추가와 프로필 갱신 시 다시 내보내고 등록합니다.

## 저장 및 회수

- 운영 파일은 `$MVPASS_SECRETS_DIR/apps`에 저장하고 API 컨테이너만 읽기 전용으로 연결합니다. 키를 포함하는 상위 폴더는 앱 배포 경로에 연결하지 않습니다.
- 배포 스크립트가 콘텐츠 해시 이름의 파일을 먼저 완성하고 운영체제별 서명 목록을 원자적으로 교체합니다. 웹과 데이터베이스를 재시작할 필요가 없습니다.
- 브라우저 링크는 URL의 프래그먼트로 처음 전달됩니다. 확인 후 주소에서 비밀값을 지우고 다운로드할 때는 기한이 있는 현재 호스트 전용 HttpOnly 쿠키를 사용합니다. iOS 설치 도구용 권한은 용도별로 나누고 최대 10분으로 제한합니다.
- 관리자 감사 기록에는 링크 발급, 다시 보기, 회수를 남깁니다. 링크 비밀값과 단말 연결 정보가 감사 기록에 포함되지 않습니다. 기관별 발급 이력은 링크 만료 7일 후 다음 발급 시 정리됩니다.
- 운영 파일을 교체할 때 실제 기기에서 새 설치, 업데이트와 기존 단말 연결 유지를 확인하세요. 단말이 보고한 버전이 바뀌면 얼굴인식과 연관된 기존 무결성 승인을 다시 확인해야 합니다.

## 운영자 OTA 발행

먼저 각 기기에 OTA를 지원하는 키오스크 앱을 한 번 설치합니다. Android와 Windows는 0.5.0 빌드 6부터 지원합니다. iPhone과 iPad는 해당 기관의 기기를 포함해 서명한 버전이 필요합니다. 이전 버전은 기관 관리자 화면의 설치 링크로 업데이트하세요.

1. [서비스 운영자](https://admin.mvpass.kr/#ota)에서 기관과 운영체제를 선택합니다. 작은 범위의 테스트 단말부터 확인합니다.
2. 환영 화면은 언어별 문구와 기본 언어, 크게 보기와 배경을 지정합니다. 문구에 `{기관명}`을 한 번 넣으면 연결한 기관명이 표시됩니다. 비워 둔 언어는 앱 기본 문구를 사용합니다.
3. 프로그램을 바꾸려면 더 높은 빌드 번호로 각 OS용 패키지를 등록한 뒤 앱 업데이트를 발행합니다. 화면 발행으로 실행 코드를 교체할 수 없습니다.
4. 발행 내역에서 기기의 확인 시각, 버전과 적용 상태를 점검합니다. 설치 파일이 바뀌거나 발행을 중단하면 기존 발행에서 새로 받을 수 없습니다. 이미 설치한 앱과 적용한 설정은 유지됩니다. 설정을 되돌리려면 원래 내용으로 다시 발행합니다.

기기가 온라인일 때 새 발행을 확인합니다. 접수 중에는 설정 적용과 자동 재시작을 미룹니다. 앱 버전이 바뀌면 얼굴인식 대상 단말의 무결성 승인을 다시 확인하세요.

- Android는 서명과 앱 ID가 같아야 합니다. 전용 태블릿에서 관리자 메뉴의 **전용 키오스크 홈 설정**을 눌러 Android의 기본 홈 앱으로 MVPASS를 직접 선택합니다. 홈 버튼도 MVPASS로 연결되며, 기본 홈 앱 변경에서 되돌릴 수 있습니다. Android 12 이상에서 설치 권한과 기기 정책이 허용되면 환영 화면에서 20초 이상 사용하지 않았을 때 자동 교체를 시도합니다. 다른 기기나 승인이 필요한 경우 관리자 메뉴에서 설치를 승인합니다. 일반 태블릿은 업데이트 후 다시 앱을 여세요.
- Windows는 압축을 푼 폴더에 쓰기 권한이 있어야 합니다. 환영 화면에서 20초 이상 사용하지 않았을 때 교체합니다. [Windows 설치와 복구](windows-kiosk.md)를 참고하세요.
- iOS와 iPadOS에서는 키오스크 관리자 메뉴에서 설치를 선택하고 Apple의 승인을 진행합니다. 기관별 서명과 기기 등록 조건은 첫 설치와 같습니다.
