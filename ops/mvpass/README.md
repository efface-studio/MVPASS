# Mac과 OrbStack에서 mvpass.kr 운영

이 저장소의 루트에서 실행한다. 운영 서버는 Mac이 깨어 있고 인터넷과 OrbStack이 실행 중일 때 접속할 수 있다. 컨테이너는 OrbStack 시작 시 다시 올라온다. 직접 중지한 컨테이너는 다시 시작해야 한다.

## 구성

- 가비아에 등록한 도메인의 네임서버는 Cloudflare 대시보드에서 해당 도메인에 배정한 두 주소를 사용한다. 이전 전에는 기존 메일 등 다른 레코드도 확인한다.
- 전용 Cloudflare Tunnel에서 `mvpass.kr`, `www.mvpass.kr`, `admin.mvpass.kr`, `*.mvpass.kr`의 게시 경로를 `http://gateway:8080`으로 지정한다. 네 주소에 프록시 DNS를 연결하고 원래 Host를 유지한다. 외부 접속은 HTTPS를 사용한다.
- 웹과 API는 각각 전용 네트워크로 게이트웨이에 연결된다. 데이터베이스 포트는 공개하지 않는다. 공개 경로는 Caddyfile에서 관리한다. 기관 웹과 운영자 웹에는 단말 API를 노출하지 않는다.
- 기기 전용 주소는 와일드카드에 포함된 `https://devices.mvpass.kr`이다. 새 연결 정보에는 이 주소와 서버 서명 공개키가 들어간다. 기관 관리자가 발급한 10분짜리 연결 정보를 앱에서 한 번만 사용한다. 기존 사설망 단말은 LAN 주소에서 계속 동작한다. 공개 주소로 바꾸려면 기존 연결을 폐기하고 새 기기로 등록한다.
- Caddy가 단말 전용 내부 네트워크의 `devices` 서비스로 `POST /v1/device/*`만 전달한다. HTTP 포트를 외부에 열지 않는다. 앱과 서버가 서로의 서명을 확인한다. 브라우저 요청, 재사용한 요청 번호, 차단된 기기의 일반 요청은 거절한다. 응답 서명키와 별개로 얼굴 모델 및 무결성 승인 조건이 충족되어야 얼굴 인증을 쓸 수 있다.
- 기관 관리자 웹에서 키오스크 설치 링크와 QR을 발급한다. [운영체제별 패키지 등록과 회수](../../docs/install.md)를 참고한다. 운영 키 폴더 아래 `apps`는 API에서 읽기 전용이며 APK 서명 키와 기기 목록은 이 폴더에 두지 않는다.
- 운영 DB 볼륨은 `mvpass_postgres`다. 운영 키는 `~/Library/Application Support/MovePass/Production`에 있다. 이 폴더와 DB 백업은 Git, 빌드 컨텍스트, 공유 폴더에 넣지 않는다. 마스터 키를 잃으면 기존 암호화 데이터를 읽을 수 없다.

## 기관 개설과 주소

1. `https://admin.mvpass.kr/`에서 MVPASS 서비스 운영자 계정으로 로그인한다. 기관 관리자 계정과 권한이 분리되어 있다.
2. **기관 추가**에서 기관명, 주소, 첫 사업장, 관리자 정보, 등급과 사용할 기능을 정한다. 서비스 안내에서 소개하는 등급별 항목을 기본으로 선택하며, 필요한 기능만 남길 수 있다. 필요한 선행 기능도 함께 적용된다.
3. 생성하면 `https://기관주소.mvpass.kr/`와 `https://기관주소.mvpass.kr/admin`을 바로 쓸 수 있다. 한글 주소도 지원하며 복사용 주소에는 표준 도메인 인코딩이 적용될 수 있다. 관리자 비밀번호는 별도의 안전한 경로로 인계한다. 개별 DNS 등록이나 재배포가 필요 없다.
4. 기관 관리자가 **신청 관리 → 접수 설정**에서 발급한 신청 링크는 기본적으로 기관 홈에 표시되지 않는다. **신청 링크 공개**를 눌러 공개한다. 숨기면 이전 링크는 유지되고, 중지하거나 재발급하면 이전 링크와 확인 주소도 만료된다.
5. 계약을 일시 중지하면 기관 홈과 관리자 화면은 404로 응답하고 기존 관리자 세션도 무효가 된다. 재개해도 이전 세션은 재사용할 수 없다. 운영자 화면에서 설정 변경 이력을 확인할 수 있다.

기존 `mvpass.kr/admin`은 기관 주소를 입력해 기관별 관리자 화면으로 이동하는 경로다. 예전에 공유한 기본 도메인의 신청 링크는 유지된다. 등록하지 않은 주소, 예약어, 여러 단계의 도메인은 기관으로 사용하지 않는다.

## 운영자 화면에서 기관 업무 처리

1. **기업·기관 관리**에서 기관명이나 주소를 검색한다. **사용자 관리**를 누르면 해당 기관의 명단이 열린다. **기관 업무**로 들어가면 운영 현황과 전체 업무 메뉴가 열린다. 기관 상세에서도 같은 두 작업을 시작할 수 있다.
2. 화면 위 보라색 줄에서 기관명과 주소를 확인한다. **기관 목록**으로 다른 기관을 고르거나 **기관 설정**으로 돌아갈 수 있다. 선택한 기관의 사용 기능과 이용 정책을 그대로 적용한다. 일시 중지한 기관은 이용을 재개해야 업무를 열 수 있다.
3. 운영자 계정으로 처리한 업무는 **변경 이력 → 기관 업무**에서 확인한다. 기관 감사 기록에는 실행자가 **서비스 운영자**로 표시된다. 업무 화면에서 로그아웃하면 같은 브라우저의 운영자 세션이 종료되며 기존 기관 관리자 세션은 유지된다.

기관별 업무 경로는 운영자 로그인과 해당 기관의 확인값이 모두 있어야 사용할 수 있다. 기관 관리자 계정을 대신 만들거나 기관 로그인 쿠키를 발급하지 않는다. 도입 시 DB 변경 사항을 먼저 적용하고 API, 기기 통신 서버, 웹, 게이트웨이를 함께 갱신한다.

## 신규 설치

OrbStack과 Node.js, Python 3이 필요하다. 기존 운영 환경을 복구하는 경우 원래 키와 DB를 먼저 복원한다. 설정 생성 명령은 기존 키를 유지하며 일부 기존 키가 누락돼 있으면 중단한다.

```sh
orbctl start
export MVPASS_VERSION="$(git rev-parse --short HEAD)"
node ops/mvpass/init.mjs
./ops/mvpass/compose build api web gateway
./ops/mvpass/compose up --no-build -d --wait
python3 ops/mvpass/check.py --local --www
```

최초 MVPASS 운영자의 아이디를 지정하고 비밀번호를 대화식으로 입력한다. 이후 기관 개설은 운영자 화면에서 진행한다.

```sh
./ops/mvpass/compose run --rm --no-deps migrate platform LOGIN
```

운영 키를 안전한 별도 저장소에 백업한다. 전용 터널의 커넥터 토큰만 표시되지 않는 입력란에 넣는다. 설치 명령 전체를 붙여넣지 않는다.

```sh
python3 ops/mvpass/tunnel.py
./ops/mvpass/compose --profile public up -d --no-deps tunnel
./ops/mvpass/compose --profile public ps
python3 ops/mvpass/check.py --www
```

## 기관 웹 주소 변경

운영자 화면에서 기관 주소를 바꾸면 이전 주소는 같은 기관에만 예약된다. 회원과 기관 관리자는 새 주소에서 다시 로그인한다. 이전 코드로는 API 호출이나 키오스크 로그인을 할 수 없다.

이전 웹 링크를 유지하려면 운영 설정 폴더의 선택 파일 `tenant-redirects.env`에 `FP_PREVIOUS_WEB_LABELS="old-center former-site"`처럼 허용할 이전 주소 앞부분만 공백으로 구분해 적는다. 한글 주소의 경우 DNS에 사용하는 ASCII 표기를 쓴다. API 컨테이너에 적용하면 이전 주소에서 회원, 관리자, 신청, 설치 페이지를 열 때 같은 기관의 현재 주소로 이동한다. 이동할 주소는 요청에서 받지 않고 주소 이력 및 활성 기관을 확인해 결정한다. 목록에서 빼거나 파일을 비우고 API 컨테이너에 반영하면 이전 주소가 다시 차단된다.

## 오류 화면 배포

잘못된 기관 주소, 로그인 복귀 오류와 일반 웹 오류는 `web/src/recovery`의 화면을 공유한다.
`npm run build:recovery`가 언어별 HTML과 기관 주소 입력 스크립트를 `.next/recovery`에 만든다.
`npm run dev`와 `npm run build`를 쓰면 이 단계가 포함된다. 미리보기에서 디자인을 바꾼 후에는 이 명령으로 정적 문서를 다시 만든다.

게이트웨이는 같은 버전의 웹 이미지에서 오류 문서만 복사한다. 웹 서버 응답이 없어도 안내와 이동 경로를 표시하기 위해서다.
오류 화면 변경 시 웹과 게이트웨이를 함께 빌드·교체한 다음 공개 홈페이지도 배포한다.
상태 코드, 이전 주소 이동, JSON API, 키오스크 통신, 정적 파일의 응답 형식을 구분해 검사한다.

## 공개 홈페이지

공개 웹 변경은 맥에 배포한 후 [Cloudflare 독립 배포 절차](public-site/README.md)를 실행해야 운영 도메인에 반영된다.

## 업데이트와 복구

먼저 실행 중인 이미지 태그를 기록한다. 기존 운영 키를 유지한다. 서비스가 정상일 때 운영 DB의 백업을 만들고 목차를 확인한다. 실제 복원 검증은 동일한 역할을 갖춘 격리 환경의 빈 DB에서 `pg_restore --exit-on-error`로 수행한다.

```sh
set -eu
umask 077
./ops/mvpass/compose --profile public images
dest="$HOME/Library/Application Support/MovePass/Production/backup-$(date +%Y%m%d-%H%M%S).dump"
./ops/mvpass/compose exec -T db pg_dump -U postgres -Fc mvpass > "$dest"
./ops/mvpass/compose exec -T db pg_restore -l < "$dest" > /dev/null
```

운영자 기능을 처음 추가할 때는 기존 키 네 개가 모두 있는지 확인한 뒤 `node ops/mvpass/init.mjs`를 실행한다. 새로 추가되는 `db_control` 키도 백업한다. 마이그레이션 후 최초 운영자를 등록한다. 검증한 커밋에서 새 이미지를 먼저 빌드하고 교체한다. 마이그레이션이 있으면 이전 서버와의 호환성을 확인한 뒤 진행한다. 공개 연결을 유지할 때 터널을 다시 만들 필요는 없다.

```sh
export MVPASS_VERSION="$(git rev-parse --short HEAD)"
./ops/mvpass/compose build api web gateway
./ops/mvpass/compose up --no-build -d --wait
python3 ops/mvpass/check.py --local --www
python3 ops/mvpass/check.py --www
```

DB 변경 없이 웹만 교체할 때는 `build web` 후 `up --no-build -d --wait --no-deps web`으로 범위를 제한한다. 새 이미지에 문제가 있고 기존 버전과 스키마가 호환되면 기록한 이미지 태그로 해당 서비스만 되돌린다.

```sh
MVPASS_VERSION="$PREVIOUS_VERSION" ./ops/mvpass/compose up --no-build --no-deps -d --wait web
```

DB 스키마를 자동으로 되돌리거나 운영 볼륨을 삭제하지 않는다. 호환되지 않는 변경이면 먼저 터널을 중지하고 백업 시점 이후 데이터의 보존과 복구 방법을 정한다.

## 접속 점검

- `python3 ops/mvpass/check.py --www --tenant 기관코드`로 해당 기관의 회원·관리자·신청·설치 화면을 로그인 없이 점검한다. 실제 등록된 주소의 앞부분만 쓰고 여러 기관이면 `--tenant`를 반복한다. 같은 명령에 `--local`을 더하면 공개 경로와 로컬 게이트웨이를 비교할 수 있다.
- 회원·관리자 문서의 캐시와 색인 제한은 유지한다. HTML 응답에 `no-transform`을 포함해 중간 서버가 문의 링크를 바꾸거나 통계 스크립트를 자동으로 추가하지 않도록 한다. 이 설정은 API와 정적 파일에 적용하지 않는다.
- `orbctl start` 후 `./ops/mvpass/compose --profile public ps`에서 각 서비스 상태를 확인한다.
- `python3 ops/mvpass/check.py --local --www`가 성공하면 `dig NS mvpass.kr`, `dig A mvpass.kr`, `dig A www.mvpass.kr`로 현재 네임서버와 DNS 응답을 비교한다. 터널 연결 상태와 개별 호스트 및 와일드카드의 게시 경로도 확인한다.
- 공개 접속만 중지하려면 `./ops/mvpass/compose --profile public stop tunnel`, 재개하려면 `./ops/mvpass/compose --profile public start tunnel`을 사용한다.

### 검색 도구 소유 확인

네이버 서치어드바이저와 Google Search Console에서 URL을 `https://mvpass.kr/`로 지정하고 HTML 태그 방식을 선택한다.
운영 설정 디렉터리 `MVPASS_SECRETS_DIR` 아래의 선택 파일 `search-owner.env`에 발급받은 공개 메타 태그의 content 값만 한 줄씩 기록한다.
네이버는 `FP_NAVER_SITE_VERIFICATION`, Google은 `FP_GOOGLE_SITE_VERIFICATION`, Bing은 `FP_BING_SITE_VERIFICATION`(msvalidate.01의 대문자 16진수 32자)을 사용한다. 비밀번호나 API 키는 넣지 않는다.

웹 컨테이너를 새로 만들고 홈페이지 원본의 head에서 확인한다. 사이트맵 주소는 `https://mvpass.kr/sitemap.xml`이다.
태그를 유지해야 소유 확인이 지속된다. 운영 담당자가 바뀌면 검색 도구에서 기존 소유자 권한과 확인 방법도 함께 점검한다.

### 공개 문서 변경 알림

[IndexNow](https://www.indexnow.org/documentation)는 공개 문서가 바뀌었음을 참여 검색사에 알린다. 검색 도구의 계정 소유 확인은 별도로 유지한다.

1. 선택 설정인 `$MVPASS_SECRETS_DIR/indexnow.env`에 `FP_INDEXNOW_PROOF=`와 전용 난수(소문자 16진수 32자)를 한 줄로 쓴다. `python3 -c 'import secrets; print(secrets.token_hex(16))'`로 생성할 수 있다. 이 값은 공개되므로 로그인 키나 다른 소유 확인 값을 재사용하지 않는다.
2. 게이트웨이를 새로 만들면 대표 주소에서만 `https://mvpass.kr/{확인값}.txt`를 읽을 수 있다. 설정 파일이 없거나 형식이 다르면 파일을 제공하지 않는다. `python3 ops/mvpass/check.py --www --indexnow-env "$MVPASS_SECRETS_DIR/indexnow.env"`로 값과 응답 헤더, 다른 호스트의 차단을 확인한다. 로컬 검사는 `--local`을 덧붙인다.
3. 배포한 공개 문서를 직접 확인하고, 실제로 변경된 대표 URL만 골라 `https://api.indexnow.org/indexnow`에 한 번 POST한다. JSON 요청의 `host`는 `mvpass.kr`, `key`는 위 확인값, `urlList`는 사이트맵에 있는 공개 주소 중 변경한 것만 담는다. 기관·기기·관리자 주소, 로그인, 예약·신청 내역이나 쿼리 문자열은 전송하지 않는다.
4. HTTP 200은 접수, 202는 확인 대기를 뜻한다. 색인 결과나 노출 순위는 검색사에서 확인한다. 게이트웨이와 점검 명령은 검색사에 URL을 전송하지 않는다.

## iOS 서명본 검사 서비스

운영자 웹의 IPA 등록 요청을 처리하는 Mac 전용 서버다. 설치본은 [설치 안내](../../docs/install.md#iphone과-ipad)를 따라 준비한다. 운영자가 제출한 파일을 실행하지 않는다.

1. 릴리스 Mac에 API 의존성을 설치한 Python 3.12 이상과 Xcode 명령줄 도구를 준비한다. 운영 컨테이너와 같은 사용자의 전용 설정 폴더를 쓴다. `MVPASS_PYTHON`에 가상 환경의 Python 경로를 지정할 수 있다.
2. 첫 설정에서 배포에 사용할 Apple Team ID를 확인한 뒤 운영 폴더의 `ios-team` 파일에 영문 대문자와 숫자로 된 10자리 값을 적는다. 파일은 현재 사용자만 읽고 쓸 수 있게 한다. 서명본에서 팀을 자동으로 바꾸지 않는다.
3. 검증한 버전의 저장소 루트에서 `./ops/mvpass/serve-ipa`를 실행한다. Mac당 한 프로세스만 실행한다. 운영 사용자 세션이나 호스트를 재시작하면 이 서버도 다시 시작한다. 이 프로세스에 공개 포트, Apple 계정, 배포용 개인 키는 필요하지 않다.
4. `./ops/mvpass/compose`로 API를 실행한다. 검사 서버가 멈추면 새 업로드를 중지하고 기존 등록본은 유지한다. 파일 등록 후 기관 관리자 웹과 기기에서 버전을 확인한다. 운영 계정과 기관 선택은 별도 권한이다.

API에 설치 파일 디렉터리 `apps`는 읽기 전용으로, 임시 `ipa-inbox`만 쓰기 가능하게 연결한다. 검사 서버가 서명된 요청에 해당하는 파일을 전용 임시 경로로 복사해 검증하고 등록한다. 업로드 작업은 최대 두 건, 기관별 한 건이다. 기기 배정 기록 `ios-registry`와 `ios-device-key`는 함께 백업한다. 원본 UDID는 배포 프로필이 들어 있는 IPA 자체에 포함되므로 파일과 설치 링크도 비공개로 다룬다. 기기 재배정 요청은 이전 기관과 새 기관의 기기 소유권을 먼저 확인한다.
