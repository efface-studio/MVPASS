# MovePass 제품 소개 영상 제작 자료

홈페이지의 **키오스크에서 관리자 화면까지** 구간은 [기기 연동 영상 제작 방법](desk/README.md)을 참고한다.

## 초기 소개 영상

초기 소개 페이지에서 사용한 영상의 [렌더링 결과](preview/)를 보관한다.

렌즈와 단말의 형상, 반사광, 카메라 경로를 [Studio.metal](Studio.metal)에서 계산한다. [render.swift](render.swift)는 SwiftUI에서 출력한 대기·완료 화면 두 장을 단말 표면에 매핑하고 오프라인으로 MP4와 대체 이미지용 프레임을 만든다. 단말 앱이나 웹 브라우저에서 이 프로그램을 실행할 필요는 없다.

Metal을 지원하는 Mac과 Swift, Xcode 명령줄 도구가 필요하다. 아래 명령은 저장소 루트에서 실행한다. 새 출력은 임시 폴더에만 저장한다. 결과를 검토한 뒤 동영상과 정지 이미지를 함께 교체한다.

```sh
work="$(mktemp -d)"
echo "$work"
cp ops/product-film/Studio.metal "$work/"
swiftc -O ops/product-film/render.swift -o "$work/render"
for picture in ready checked-in
do
  sips -s format png "web/public/product/$picture.webp" --out "$work/$picture.png"
done
(
  cd "$work" || exit 1
  ./render 1792 960 6 showcase 210
  ./render 1080 1080 5 showcase-portrait 180
  ./render 1792 960 6 full 0 .448 .675 1
  ./render 1080 1080 5 mob 0 .448 .675 1
)
```

마지막 인수로 프레임 수를 주면 30fps 무음 영상을, 0에서 1까지 위치를 나열하면 정지 이미지를 생성한다. 정지 이미지는 순서대로 lens, body, scan, complete에 해당한다. 가로는 너비 1360px, 세로는 너비 840px의 WebP(품질 85)로 변환한다. 비율과 파일명은 보관한 결과 파일을 따른다. 소스 이미지는 테스트용 합성 명단만 사용한다.

이 렌더러는 macOS 27 SDK에서 이전 AVAssetWriter 입력 API 관련 경고가 발생한다. 웹 배포나 iOS 앱 빌드와 별개다.

## 태블릿·스마트폰·키오스크 소개 영상

[기기 장면](hardware/scene.mjs)은 매장에서 쓰는 태블릿에서 시작해 스마트폰 출석과 로비 키오스크를 차례로 보여 준다. 기기, 유리, 받침대, 바닥 반사와 카메라를 오프라인으로 렌더링한다. 30fps 영상의 90번째 프레임에서 스마트폰, 176번째 프레임에서 키오스크 설명으로 바뀐다. 등장 시점을 옮길 때는 [화면 설명 전환](../../web/src/components/home/useScrollFilm.ts)도 함께 조정한다.

[기기 연동 영상](desk/README.md)과 같은 제작 환경에서 저장소 루트 기준으로 실행한다.

```sh
work="$(mktemp -d)"
npm install --prefix "$work" --no-audit --no-fund --ignore-scripts three@0.188.0
export NODE_PATH="$work/node_modules"
node ops/product-film/desk/render.mjs "$work/hardware" hardware 2300
bash ops/product-film/hardware/encode.sh "$work/hardware"
ls -lh "$work/hardware/encoded"
```

출력 폴더에서 기본 영상과 작은 화면용 영상, 시작 장면과 세 기기가 모두 보이는 정지 화면을 확인한다. 네 파일을 함께 `web/public/product`에 적용하고 `useScrollFilm.ts`와 `reception.css`에서 캐시 버전을 갱신한다.
