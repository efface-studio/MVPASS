# MovePass 소개 페이지와 관리자

## 주소와 실행

기존 관리자와 같은 React · TypeScript · Tailwind CSS 프로젝트에서 Next.js App Router로 제공한다. Node 버전과 실행 스크립트는 [package.json](../web/package.json)을 따른다.

```sh
cd web
npm ci
export FP_API_ORIGIN=http://127.0.0.1:8311
npm run typecheck && npm run lint && npm run build
npm run start -- -H 127.0.0.1 -p 3410
```

기본 주소 `/`와 `/home`은 소개 페이지다. `/admin`은 로그인 및 관리자 화면이다. 운영 중이던 관리자 주소의 바로가기와 해시를 유지하려면 시작 시 `FP_ADMIN_ROOT=1`을 준다. 이때 `/`는 관리자로 연결하고 `/home`으로 소개 페이지를 제공한다. 웹 빌드 때 `FP_API_ORIGIN`을 지정하고 인증 서버의 `FP_ORIGIN`은 브라우저가 실제로 사용하는 origin에 맞춘다. 단말 전용 API나 로컬 로그인 정보를 공개 사이트에 노출하지 않는다. 공개 호스트를 분리할 때는 관리자와 기기 경로를 승인된 별도 호스트에서만 제공한다.

관리자 로그인 전에는 공개 페이지에서 사용자·사업장·단말 API를 요청하지 않는다. 관리자에 연결된 사용자를 예시로 사용하지 않는다. 실제 서비스는 MovePass이며, MVPASS는 워드마크다. `FacePass`가 남은 저장소 경로, 앱 식별자, 보안 키 이름 및 연결 설정 파일명은 기존 설치와 호환하기 위한 내부 명칭이다.

## 화면 구성과 촬영 자료

[토스](https://toss.im/)에서 스크롤을 이용한 소개 방식을, [다우오피스](https://daouoffice.com/)와 제공된 화면에서 좁은 아이콘 메뉴와 통합 도구 배치를 참고했다. 소개 화면의 레이아웃과 코드, 제품 이미지는 이 프로젝트용으로 만들었다. MVPASS의 기울기와 V 형태는 [벡터 원본](../web/public/mvpass.svg)에 정의했다. 웹 글꼴은 [Pretendard Variable v1.3.9](https://github.com/orioncactus/pretendard/tree/v1.3.9) 원본 WOFF2를 [OFL](../web/public/fonts/OFL.txt)과 함께 로컬에서 제공한다.

- [홈페이지](../web/src/app/page.tsx)와 [스크롤 전환](../web/src/components/home/KioskScene.tsx), [관리 화면 전환](../web/src/components/home/ConsoleTour.tsx)을 분리했다. 스크롤 중에는 활성 장면의 CSS 변수만 프레임 단위로 갱신한다. 모션 감소 옵션에서는 고정과 확대를 끈다. 터치나 마우스 휠의 기본 스크롤을 가로채지 않는다.
- [제품 리소스](../web/public/product/)의 `reception.webp`와 `reception-tall.webp`는 연출 사진이다. 브라우저가 화면 비율에 맞는 하나를 선택한다. CSS 원근 변환의 기준은 각 사진에 찍힌 표시 영역의 네 꼭짓점이다. 배경이나 촬영 각도가 바뀌면 투영 값을 재측정한다.
- `ready.webp`, `checked-in.webp`는 iOS 출석 앱의 KioskHeader, IdleFace 안의 FaceGlyph, 대기 및 완료 화면을 SwiftUI ImageRenderer로 렌더링했다. 시각과 이름은 가상 값이다. 휴대폰 화면을 녹화하거나 얼굴인식에 사용한 사진을 게시하지 않는다.
- `admin-overview.webp`, `admin-visits.webp`, `admin-bookings.webp`, `admin-mobile.webp`는 격리한 테스트 DB에 가상 조직과 기기를 등록한 뒤 실제 관리자에서 캡처했다. 소개용 예시이며 상용 고객 수나 실측 성능에 대한 주장이 아니다.
- `check-in.webp`의 인물과 단말은 연출 이미지다. 양산 하드웨어나 실제 고객 사례를 뜻하지 않는다. 얼굴 등록이나 정확도 평가에 사용하지 않았다.

## 이미지 생성 기록

내장 image_gen 도구로 세 장을 생성했다. 두 번째와 세 번째 생성에 첫 번째 원본을 제공했다. 아래는 최종 프롬프트 원문이다.

### reception.webp

```text
Use case: photorealistic commercial product photograph for the wide hero banner of a premium Korean attendance kiosk website. A real camera shot, art directed like a restrained Korean industrial design campaign, NOT an illustration, computer interface or website. Extra wide landscape 16:9 edge to edge, a quiet early morning inside the entrance of a beautiful modern Seoul members' club / bright office, airy cool natural window light. On the RIGHT, the sole hero product is a modestly sized premium 11-inch tablet attendance kiosk, upright portrait orientation, with a slim, very precisely machined brushed silver aluminum enclosure, subtle rounded corners, thin even satin black glass bezel, a single tiny circular front camera lens centered in top bezel. Very believable purposeful premium contemporary check-in terminal, set on a single slim, gently inclined folded anodized silver pedestal with an elegant horizontal flat foot on a pale concrete reception counter. No cash terminal. Show the complete kiosk and base large in frame, its center at 72% of image width, its top around 12% from the top, bottom at 89%, strong composition. The display faces nearly straight at us but angled just slightly to the left so a narrow right metal edge and depth are visible. Portrait glass display aspect close to 3:4, entire active area is a flat clean evenly lit pale off-white EMPTY display, absolutely NO text or graphics on it. We will composite a real app here in post. Subtle real glass reflection at one edge. No screen stand seams or clutter. Sharp product focus, true detailed materials, understated realistic shadows and gentle film grain, tactile counter surface and soft sun streaks. Background beautifully lit and gently out of focus, floor-to-ceiling windows with sunlit fresh green trees and natural blue-grey shadows visible at the far right. A calm pale silver-white softly lit plaster wall dominates the LEFT 52 percent of the photo and has to stay very light and utterly empty for a later dark headline. No large objects or dark lines left of midpoint. Slight slope of soft daylight across the wall. Natural, breezy, with a hint of sky reflected in the metal, calm morning atmosphere. Editorial 65mm product photography, accurate verticals with very little lens distortion, crisp macro material details, balanced exposure. No people, no faces, no food, no gadgets, no plants sitting on the desk, no signs, no visible words or logos anywhere, no render aesthetic, no neon, no dark vignette or gradient, no UI elements, no artificial 3D decoration, no overexposed white studio background.
```

### check-in.webp

```text
Use case: original editorial lifestyle photo for a Korean check-in service's web page. The reference image shows the EXACT silver tablet terminal, quiet Seoul office and sunlight. Preserve its black front bezel, single camera in center, thin silver aluminum back, and same folded metal stand on pale grey counter. Take a DIFFERENT photograph in this location with a human using that kiosk, seen this time from behind the device. Landscape 3:2 photograph, elegant, bright and real. In the foreground at the lower left we see the UNBRANDED SILVER BACK OF THE KIOSK about 11 inches tall, the display facing away from us. Behind it at frame right a young Korean professional adult woman about 32, gaze directed slightly down and to the left into the screen of the kiosk at a comfortable distance. Candid half profile / three quarter portrait, eyes visible, a subtle genuine friendly smile with relaxed cheeks, ordinary dark hair loosely tied back with a few flyaways, real skin texture and freckles, light blue understated cotton button down shirt, simple dark bag strap over one shoulder, upper torso visible. She is on her way to a creative studio, in the middle of a check-in, standing naturally, hands completely outside the frame, not posing for the camera. Medium tight crop at waist. The terminal in left foreground is gently out of focus, back side with no marks. Her face and gaze are in focus. Behind her is a modern sunlit calm studio lobby, warm window highlights and soft summer green foliage bokeh, airy cool neutral colors, soft blue window reflections, camera at her shoulder level. Lightly analog grain, soft roll-off, real daylight. Shot by a documentary photographer with an 85mm lens for a premium Korean tech campaign. No artificial overlays, no clunky technology, no plastic doll skin or heavy retouching, no tech light beams, no words, no logos, no accessories in focus, no crowds, no screens facing us, no exaggerated expression. The photograph fills the whole image.
```

### reception-tall.webp

```text
Use case: portrait MOBILE hero photograph, a second vertical shot of the exact same brushed silver self check-in tablet on this same reception counter. Beauty product photography with very tall 9:16 portrait composition, camera pulled back and composed much higher up the wall. Please CHANGE COMPOSITION, place the complete kiosk CENTERED in the lower part of frame. It should be just 46 percent of the image height, with the camera lens around 50 percent from the top and the foot near 95 percent. Keep its black bezel and precise thin folded silver stand and BLANK off-white screen facing directly at camera, portrait screen roughly 2:3. Keep the device and the entire base sharp; subtle side highlights, tiny black camera sensor centered above display. It is a real premium product. The upper 48% of the picture is reserved for a later dark headline: this whole upper half must be very quiet uninterrupted pale matte OFF-WHITE wall color, light real plaster with a minimal soft subtle pattern of natural morning light, no objects or bright outlines, no artificial gradient. At the far right edge in the lower half a glimpse of floor-to-ceiling glazed windows with soft green leaves outside, low contrast and out of focus. Korean design-studio aesthetic, natural early morning light, cinematic editorial image, only one tablet. No large potted plants, no colors except silver, muted blue-grey, pale white, and a touch of blurred greens low and far to the right. No lettering anywhere, no text, no icons, no screen content on the blank ivory display, no people or logos. Do not crop the device or its base; it must be centered in the bottom half with the entire upper half of wall free. This image is a photographic element without copy.
```
