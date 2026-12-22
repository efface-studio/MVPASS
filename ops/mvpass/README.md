# Mac과 OrbStack에서 mvpass.kr 운영

이 저장소의 루트에서 실행한다. 운영 서버는 Mac이 깨어 있고 인터넷과 OrbStack이 실행 중일 때 접속할 수 있다. 컨테이너는 OrbStack 시작 시 다시 올라온다. 직접 중지한 컨테이너는 다시 시작해야 한다.

## 구성

- 가비아에 등록한 도메인의 네임서버는 Cloudflare 대시보드에서 해당 도메인에 배정한 두 주소를 사용한다. 이전 전에는 기존 메일 등 다른 레코드도 확인한다.
- 전용 Cloudflare Tunnel에서 `mvpass.kr`과 `www.mvpass.kr`의 서비스를 모두 `http://gateway:8080`으로 지정한다. 외부 접속은 HTTPS를 사용한다. 게이트웨이는 HTTP 요청을 HTTPS로 보내고 관리와 신청 요청은 기본 도메인으로 통일한다.
- 웹과 API는 각각 전용 네트워크로 게이트웨이에 연결된다. 데이터베이스 포트는 공개하지 않는다. 공개 경로는 Caddyfile에서 관리한다. 등록 단말 연결과 내부 상태 확인 경로는 이 사이트에서 공개하지 않는다.
- 운영 DB 볼륨은 `mvpass_postgres`다. 운영 키는 `~/Library/Application Support/MovePass/Production`에 있다. 이 폴더와 DB 백업은 Git, 빌드 컨텍스트, 공유 폴더에 넣지 않는다. 마스터 키를 잃으면 기존 암호화 데이터를 읽을 수 없다.

## 신규 설치

OrbStack과 Node.js, Python 3이 필요하다. 기존 운영 환경을 복구하는 경우 원래 키와 DB를 먼저 복원한다. 초기화 명령은 새 설치에만 사용한다.

```sh
orbctl start
export MVPASS_VERSION="$(git rev-parse --short HEAD)"
node ops/mvpass/init.mjs
./ops/mvpass/compose build api web gateway
./ops/mvpass/compose up --no-build -d --wait
python3 ops/mvpass/check.py --local --www
```

최초 관리자만 조직 코드와 계정, 기관명을 실제 값으로 바꿔 등록한다. 암호는 대화식으로 입력한다.

```sh
./ops/mvpass/compose run --rm --no-deps migrate admin ORGANIZATION LOGIN --new-org-name '기관명'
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

검증한 커밋에서 새 이미지를 먼저 빌드하고 교체한다. 마이그레이션이 있으면 이전 서버와의 호환성을 확인한 뒤 진행한다. 공개 연결을 유지할 때 터널을 다시 만들 필요는 없다.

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
- `python3 ops/mvpass/check.py --local --www`가 성공하면 `dig NS mvpass.kr`, `dig A mvpass.kr`, `dig A www.mvpass.kr`로 현재 네임서버와 DNS 응답을 비교한다. 터널 연결 상태와 두 호스트의 게시 경로도 확인한다.
- 공개 접속만 중지하려면 `./ops/mvpass/compose --profile public stop tunnel`, 재개하려면 `./ops/mvpass/compose --profile public start tunnel`을 사용한다.
