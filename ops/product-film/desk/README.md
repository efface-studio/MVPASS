# 키오스크에서 관리자 화면까지

홈페이지의 `#desk` 영상은 이페이스 로비에서 발생한 출석 한 건을 따라간다. 데이터와 인물은 시연용이다. 화면에 보이는 검색과 엑셀 다운로드는 영상에 포함되어 있고, 홈페이지에서 운영 API를 호출하지 않는다.

| 시간 | 동작 |
| --- | --- |
| 0~5.2초 | 키오스크에서 얼굴 인증을 누르면 인식 영역이 좁아지고 완료 화면이 나타난다. |
| 5.2~9.35초 | 이름, 출석 시각, 위치가 표시된 기록이 관리자 화면으로 이동한다. |
| 9.35~12.2초 | 출석이 85건에서 86건으로 바뀌며 맨 위에 새 기록이 보인다. |
| 12.2~16.6초 | 전체 기록에서 홍길동을 입력하고 조회한다. |
| 16.6~20초 | 엑셀 다운로드를 누르고 저장 완료를 확인한다. |

[scene.mjs](scene.mjs)에서 기기, 조명, 카메라 경로를, [displays.mjs](displays.mjs)에서 각 화면의 동작과 표시 데이터를 편집한다. 화면 이미지는 `web/public/product`의 시연 자료를 재사용한다. 세 구도 모두 30fps이며 0~600번 프레임에 대응한다. 장면 길이를 변경할 때는 [스크롤 시간과 자막 구간](../../../web/src/components/home/useScrollFilm.ts)도 함께 조정한다.

가로로 긴 화면에는 16:9 구도, 가로세로 비가 1 초과 1.5 미만인 화면에는 5:4 구도, 정사각형과 세로 화면에는 3:4 구도를 사용한다. 가로 영상은 화면을 가득 채우고, 두 기기를 동시에 보여줄 때만 카메라가 더 멀어진다. 출석 알림은 하나의 둥근 면에 그린다. 앞면과 곡률이 다른 선이나 뒷판을 덧대지 않는다.

## 다시 만들기

저장소 루트에서 실행한다. 웹 프로젝트의 기존 Playwright와 로컬 Google Chrome, WebGL 2, libx264를 지원하는 FFmpeg, cwebp를 사용한다. Three.js는 임시 폴더에만 설치한다. 브라우저에는 미리 렌더링한 MP4와 첫 프레임 WebP만 전달된다.

```sh
work="$(mktemp -d)"
studio="ops/product-film/desk"
npm install --prefix "$work" --no-audit --no-fund --ignore-scripts three@0.188.0
export NODE_PATH="$work/node_modules"
node "$studio/render.mjs" "$work/wide" wide 2880
node "$studio/render.mjs" "$work/classic" classic 2160
node "$studio/render.mjs" "$work/portrait" portrait 1440
bash "$studio/encode.sh" "$work"
ls -lh "$work/encoded"
```

일부 프레임만 확인하려면 마지막에 프레임 번호를 나열한다.

```sh
node "$studio/render.mjs" "$work/sample" wide 1920 30 81 132 219 295 423 480 566
```

첫 프레임, 마지막 프레임, 양방향 탐색을 확인한 뒤 `encoded`의 네 영상과 세 포스터를 함께 `web/public/product`에 반영한다. 파일을 교체할 때는 `useScrollFilm.ts`와 `reception.css`에서 기기 연동 영상 및 포스터의 캐시 버전을 함께 갱신한다.
