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

로컬에서 소스 수정 사항을 즉시 확인할 때는 같은 포트에 서버가 중복 실행되지 않도록 하고 `FP_ADMIN_ROOT=1 FP_API_ORIGIN=http://127.0.0.1:8311 npm run dev -- -H 127.0.0.1 -p 3410`으로 실행한다. `next start`는 마지막으로 빌드한 파일을 제공한다.

## 가격 안내

홈의 상단 메뉴와 하단 링크에서 [가격 안내](../web/src/app/pricing/page.tsx) 페이지 `/pricing`으로 이동한다. 홈 스크롤에는 가격표를 표시하지 않는다. 가격 안내는 서비스 일시 구매비와 도입 후 서버 관리·점검에 대한 월 유지보수비로 구분한다. 가격은 비교용 예시 금액으로 안내한다. 얼굴 등록, 얼굴인식 기반 출석·예약 인증, 이름·소속 표시와 얼굴 정보·오프라인 출석 동기화는 기관·단체·센터 등급에만 표시한다. QR 출석과 담당자 수동 출석은 베이직부터 모든 등급에 포함한다. 세 등급의 일시 구매, 1·3년 분납과 총액, 약정별 서버 유지보수비를 구분한다. 기관 홈페이지는 별도 선택 상품으로 표시한다. 서비스 구매비, 서버 유지보수비, 홈페이지 선택 상품은 모두 부가세(VAT) 별도다. 최종 금액과 제공 범위는 견적에서 확인한다. 개인정보를 지운 빈 양식을 받아 제출용 출력 기능을 맞춤 제작한다. 베이직은 지정 서식 PDF를, 스탠다드와 기관·단체·센터는 지정 서식 Excel과 PDF를 제공한다. 표준 Excel 다운로드와는 별개다. 문의 링크는 사용자의 이메일 앱을 열며 사이트에서 파일을 수집하거나 자동 전송하지 않는다.

관리자 로그인 전에는 공개 페이지에서 사용자·사업장·단말 API를 요청하지 않는다. 관리자에 연결된 사용자를 예시로 사용하지 않는다. 실제 서비스는 MovePass이며, MVPASS는 워드마크다. `FacePass`가 남은 저장소 경로, 앱 식별자, 보안 키 이름 및 연결 설정 파일명은 기존 설치와 호환하기 위한 내부 명칭이다.

## 화면 구성과 촬영 자료

[토스](https://toss.im/)에서 스크롤을 이용한 소개 방식을, [다우오피스](https://daouoffice.com/)와 제공된 화면에서 좁은 아이콘 메뉴와 통합 도구 배치를 참고했다. 소개 화면의 레이아웃과 코드, 제품 이미지는 이 프로젝트용으로 만들었다. MVPASS의 기울기와 V 형태는 [벡터 원본](../web/public/mvpass.svg)에 정의했다. 웹 글꼴은 [Pretendard Variable v1.3.9](https://github.com/orioncactus/pretendard/tree/v1.3.9) 원본 WOFF2를 [OFL](../web/public/fonts/OFL.txt)과 함께 로컬에서 제공한다.

- [홈페이지](../web/src/app/home/page.tsx)와 [스크롤 전환](../web/src/components/home/useScrollScene.ts), [관리 화면 전환](../web/src/components/home/ConsoleTour.tsx)을 분리했다. 스크롤 중에는 활성 장면의 CSS 변수만 프레임 단위로 갱신한다. 모션 감소 옵션에서는 고정과 확대를 끈다. 터치나 마우스 휠의 기본 스크롤을 가로채지 않는다.
- [제품 리소스](../web/public/product/)의 `reception.webp`와 `reception-tall.webp`는 연출 사진이다. 브라우저가 화면 비율에 맞는 하나를 선택한다. CSS 원근 변환의 기준은 각 사진에 찍힌 표시 영역의 네 꼭짓점이다. 배경이나 촬영 각도가 바뀌면 투영 값을 재측정한다.
- 첫 화면은 왼쪽 얼굴인식과 오른쪽 QR 출석을 나란히 배치한다. 스크롤하면 얼굴 확인과 완료 화면, 회원 웹 로그인, 대관·방문·대여 선택과 회원 QR 생성, 현장 기기의 QR 스캔, 완료 화면이 순서대로 나타난다. `checkin-example.svg`는 “MovePass 출석 화면 예시” 문구만 담고 있다. 소개 페이지는 로그인이나 출석 요청을 보내지 않는다.
- `/home#applications`에는 장소 대관·외부 방문·물품 대여 신청과 사용 종료·퇴실·반납 내역을 담았다. `apply-*`, `receipt-*`와 `admin-*` 예시는 테스트용 사업장과 가상 신청자의 실제 웹 화면을 각각 키오스크 비율과 데스크톱에서 촬영했다. 신청 확인 주소와 전화번호는 포함하지 않는다.
- `ready.webp`, `checked-in.webp`, `ipad-ready.webp`, `ios-ready.webp`, `ios-checked.webp`는 iOS 출석 앱의 KioskHeader, IdleFace 안의 FaceGlyph, 대기 및 완료 화면을 SwiftUI ImageRenderer로 렌더링했다. 시각과 이름은 가상 값이다. 휴대폰 화면을 녹화하거나 얼굴인식에 사용한 사진을 게시하지 않는다.
- `admin-overview.webp`, `admin-visits.webp`, `admin-bookings.webp`, `admin-mobile.webp`는 격리한 테스트 DB에 가상 조직과 기기를 등록한 뒤 실제 관리자에서 캡처했다. 소개용 예시이며 상용 고객 수나 실측 성능에 대한 주장이 아니다.
- `check-in.webp`의 인물과 단말은 연출 이미지다. 양산 하드웨어나 실제 고객 사례를 뜻하지 않는다. 얼굴 등록이나 정확도 평가에 사용하지 않았다.

## 스크롤 장면과 동작 계획

```text
홈  → 두 손 가볍게. Just show up. → 얼굴인식과 QR 출석 → 대관·방문·대여 신청과 처리 결과
    → 태블릿과 휴대폰
    → 얼굴 등록 안내 → 제품 영상 → 관리자 화면 → iOS 출석과 서버 동기화
    → 자주 묻는 질문 → 운영사 정보
```

- 페이지와 FAQ는 서버에서 출력한다. 상단 메뉴와 각 장면은 클라이언트에서 자기 상태만 관리한다. API 요청과 전역 상태 저장소는 필요 없다. `screens`는 표시 이름과 설명, 이미지 경로 및 대체 문구를 가진 읽기 전용 목록이다. `selected`는 현재 탭 번호다. 스크롤 비율은 컴포넌트를 매 프레임 다시 렌더링하지 않도록 별도로 관리한다.
- 문장이 사라진 뒤 키오스크를 확대한다. 보유 중인 아이패드·갤럭시 탭·아이폰·갤럭시 폰을 활용하는 방법과 권장 사양을 보여 준다. 다음 구간에서는 정면과 좌우 등록률을 보여 준다. 관리자 화면은 선택한 탭과 같은 위치에 정렬된다. 사용자가 중간에 멈춰도 한 화면으로 이동을 마친다. 고정은 CSS sticky로, 전환은 GSAP과 [ScrollTrigger](https://gsap.com/docs/v3/Plugins/ScrollTrigger/)로 구현한다. 관리자 자체에는 애니메이션 라이브러리를 넣지 않는다.
- 화면 위계는 타이틀 36~88px, 본문 16~22px, 넓은 바깥 여백과 흰색 바탕으로 구성한다. 잉크 #111820, 동작 #1854ed, 관리자 창의 검정 그림자, 본문 #4b5664, 종이 #ffffff 색상을 쓴다. Tailwind CSS 레이아웃과 홈 전용 스타일을 함께 사용한다. 장면 크기는 화면에 따라 계산하고 프레임 간 변경은 투명도와 변환 위주로 제한한다.
- 작은 화면에서는 사진을 세로로 전환한다. 이미지 확대와 스크롤 위치에 따라 노출되는 문장을 조절한다. 모션 감소 시에는 일반 문서 순서로 읽을 수 있게 하고 탭 선택, 화살표 키, 확대와 닫기를 유지한다. 화면 전환 시 구독을 해제한다. 외부 입력, 얼굴 데이터, 계정 값, 임의 URL 및 인라인 실행 코드에 의존하지 않는다.

## 스크롤과 성능

상단 내비게이션은 투명하다. 모바일 메뉴 목록에는 흰색을 쓴다. `--pace: 3`은 첫 구현의 3배, 직전 구현의 1.5배 스크롤 거리다. 앞 장면과 다음 장면 모두 동일한 스크롤 위치에서 투명도를 계산한다. 탭 전환은 스크롤 정지 위치와 관계없이 1.08초 이내에 한 화면으로 맞춘다.

[제품 영상](../web/src/components/home/ProductFilm.tsx)은 Metal로 제작한 3차원 단말과 iOS 출석 화면을 합성한 무음 H.264 영상이다. 매크로 렌즈, 기기 회전, 얼굴 확인, 출석 기록을 순서대로 보여 준다. 기기 카메라는 사용하지 않는다. 로컬에서 렌더링한 연출 영상으로 실제 인식 속도를 나타내지 않는다. 가로는 1,792 × 960, 210프레임, 세로는 중앙을 잘라 쓰는 1,080 × 1,080, 180프레임이다. 프레임률은 30 fps, 키프레임 간격은 최대 5프레임이다. 구간에 가까워지면 한 종류만 요청하고 이전 탐색이 끝나면 가장 최근 요청 위치만 디코딩한다. 동작 줄이기, 데이터 절약 설정을 제공하는 브라우저, 미지원 재생 환경에서는 WebP를 사용한다.

소개 페이지에는 OFL 라이선스의 Pretendard Variable에서 본문에 필요한 글자만 남기고 패밀리 이름을 MovePass Home으로 바꾼 글꼴을 적용했다. 관리자 화면에는 전체 글꼴을 유지한다. 소개 문구를 변경하면 별도 도구 환경에서 `fonttools[woff]`를 설치하고 저장소 루트에서 `python ops/subset_home.py`를 실행한다. 새 문자는 시스템 대체 글꼴로도 표시된다.

2026-12-22 Mac M2 Pro에서 로컬 배포 빌드를 Chrome으로 열고, 초기화 후 Resource Timing의 리소스별 encodedBodySize를 합산했다. HTML과 헤더를 제외한 값으로 1,440 × 900에서 약 2.39MB가 401KB로, 390 × 844에서는 2.34MB가 352KB로 줄었다. 두 화면 모두 첫 진입 시 MP4 요청은 0건이었다. 제품 영상 구간을 196회에 나눠 이동했을 때 requestAnimationFrame 간격 P95는 각각 16.7ms, 16.8ms였다. 영상 디코딩 FPS나 실제 iPhone·Android 측정값과 구분한다.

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
