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
