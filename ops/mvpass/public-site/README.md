# 공개 홈페이지 독립 배포

Cloudflare Worker `mvpass-public`과 정적 자산이 루트와 www의 홈페이지, 가격, 가이드, 검색 문서와 이미지를 제공한다. HTML의 스크립트 nonce는 요청마다 다시 만든다. Windows용 문서도 따로 내보낸다. 공개 파일은 맥 종료 후에도 유지된다.

기관과 운영자 서브도메인은 Worker 경로에 등록하지 않는다. 루트와 www의 로그인, 신청, API, IndexNow 소유 확인 파일과 새 빌드의 추가 청크는 기존 터널로 전달한다. 터널 DNS 주소를 삭제하거나 Workers Custom Domain으로 바꾸지 않는다.

## 변경 반영

공개 콘텐츠 변경 시 맥에 해당 웹 버전을 먼저 올리고 이 폴더에서 아래 명령을 실행한다. 단순히 맥의 컨테이너를 갱신하면 Cloudflare의 공개본은 바뀌지 않는다. Node.js와 Wrangler 로그인, OrbStack과 로컬 게이트웨이가 필요하다. 내보낼 때 관리 세션이나 요청 쿠키를 사용하지 않는다.

`TENANT_SLUG`에는 점검할 기관의 현재 주소 앞부분을 넣는다. 한글도 사용할 수 있다.

```sh
python3 build.py
npx --yes wrangler@4.177.0 deploy --env preview
# 위에서 발급된 workers.dev 주소로 검사한다. 미리보기는 원본 서버에 요청을 보내지 않는다.
python3 verify.py "$PREVIEW_ORIGIN"
npx --yes wrangler@4.177.0 deploy --env=""
python3 verify.py https://mvpass.kr
python3 verify.py https://www.mvpass.kr
python3 ../check.py --www --tenant "$TENANT_SLUG" --tenant efface
```

공개본을 교체할 때는 `MVPASS_PREVIOUS_PUBLIC_BUILD`에 직전 운영 배포의 `public-site/build` 절대 경로를 지정하고 `python3 build.py`를 실행한다. 처음 배포하거나 이전 파일을 즉시 내려야 할 때는 지정하지 않는다. 직전 공개 HTML이 참조한 해시 경로의 JS·CSS와 지연 로딩 파일을 한 버전 동안 유지한다. `retained.json`은 다음 빌드에서 보존 대상을 구분하는 로컬 목록으로, 정적 자산에 포함되지 않는다.

새 경로가 전파될 때 기존 응답이 섞일 수 있으므로 출처 헤더가 없으면 전파 후 재검사한다. 새 공개 페이지나 리소스 경로를 추가할 때는 build.py의 허용 목록과 검사도 갱신한다.

잘못된 주소와 일시 장애 안내는 같은 웹 빌드의 독립 HTML을 사용한다.
`build.py`는 공개 가능한 문서만 `build/errors.json`에 모은다. 기관 전용 화면과 스크립트는 포함하지 않는다.
`verify.py`는 언어별 404 상태 코드, 본문과 캐시·검색 제외 헤더까지 점검한다.

## 복구

이전 Worker 버전으로 복구하려면 Wrangler의 배포 이력에서 버전을 확인하고 해당 버전으로 롤백한다. 최초 배포 이전 구성으로 돌아갈 때는 맥의 게이트웨이를 먼저 점검하고 이 Worker의 루트 및 www 경로 두 개만 해제한다.
