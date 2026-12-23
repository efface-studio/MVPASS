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

- `orbctl start` 후 `./ops/mvpass/compose --profile public ps`에서 각 서비스 상태를 확인한다.
- `python3 ops/mvpass/check.py --local --www`가 성공하면 `dig NS mvpass.kr`, `dig A mvpass.kr`, `dig A www.mvpass.kr`로 현재 네임서버와 DNS 응답을 비교한다. 터널 연결 상태와 개별 호스트 및 와일드카드의 게시 경로도 확인한다.
- 공개 접속만 중지하려면 `./ops/mvpass/compose --profile public stop tunnel`, 재개하려면 `./ops/mvpass/compose --profile public start tunnel`을 사용한다.

### 검색 도구 소유 확인

네이버 서치어드바이저와 Google Search Console에서 URL을 `https://mvpass.kr/`로 지정하고 HTML 태그 방식을 선택한다.
운영 설정 디렉터리 `MVPASS_SECRETS_DIR` 아래의 선택 파일 `search-owner.env`에 발급받은 공개 메타 태그의 content 값만 한 줄씩 기록한다.
네이버는 `FP_NAVER_SITE_VERIFICATION`, Google은 `FP_GOOGLE_SITE_VERIFICATION`, Bing은 `FP_BING_SITE_VERIFICATION`(msvalidate.01의 대문자 16진수 32자)을 사용한다. 비밀번호나 API 키는 넣지 않는다.

웹 컨테이너를 새로 만들고 홈페이지 원본의 head에서 확인한다. 사이트맵 주소는 `https://mvpass.kr/sitemap.xml`이다.
태그를 유지해야 소유 확인이 지속된다. 운영 담당자가 바뀌면 검색 도구에서 기존 소유자 권한과 확인 방법도 함께 점검한다.
