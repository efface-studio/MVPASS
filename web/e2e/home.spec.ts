import { expect, test } from "@playwright/test";

test("홈페이지는 관리자 API를 호출하지 않고 출석 과정과 관리자 화면을 보여 준다", async ({page}) => {
  // Compile the admin route first so a WebKit dev-server reload cannot interrupt the login link.
  await page.request.get("/admin");
  const devices: string[] = [];
  const errors: string[] = [];
  page.on("request", r => { if (new URL(r.url()).pathname.startsWith("/v1/")) devices.push(r.method()); });
  page.on("pageerror", err => errors.push(err.name));
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  await expect(page.getByRole("heading",{level:1})).toContainText("두 손 가볍게.");
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","start");
  const header = page.getByRole("banner");
  await expect(header).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const intro = header.getByRole("link", { name: "서비스 소개", exact: true });
  await intro.focus();
  const gap = await intro.evaluate(el => {
    const bar = getComputedStyle(el, "::after");
    return parseFloat(bar.top) - el.clientHeight / 2 - parseFloat(getComputedStyle(el).fontSize) / 2;
  });
  expect(gap).toBeGreaterThanOrEqual(2);
  expect(gap).toBeLessThan(8);
  await expect(page.locator(".mp-lobby")).toHaveJSProperty("naturalWidth",1672);
  expect(await page.locator("main > section").evaluateAll(nodes=>nodes.map(n=>n.id)))
    .toEqual(["start","overview","tablets","console","desk","kiosk","faq"]);
  await page.locator("#check-in").evaluate(node => node.scrollIntoView({behavior:"instant"}));
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","result");
  await expect(page.locator("#start .mp-verified")).toHaveCSS("opacity","1");
  await expect(page.locator("#start .mp-verified")).toHaveAttribute("alt", "인증 완료. 환영합니다, 홍길동님 (정기 회원). 12월 23일 13:10:41");
  await expect(page.locator("#start .mp-verified")).toHaveJSProperty("naturalWidth",1380);
  await expect(page.locator("#start .mp-camera,#start .mp-web-demo,#start .mp-code-reader")).toHaveCount(0);
  await page.getByRole("button",{name:"주요 기능"}).click();
  await page.locator("#site-menu").getByRole("link",{name:"관리자 기능"}).click();
  await expect(page.locator(".mp-console-demo")).toBeVisible();
  await page.getByRole("button",{name:"예약 관리 크게 보기"}).click();
  const modal = page.getByRole("dialog");
  await expect(modal).toBeVisible();
  await expect(modal.getByRole("img")).toHaveJSProperty("naturalWidth",1995);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await page.getByText("얼굴 사진이 관리자에게 보이나요?").click();
  await expect(page.getByText(/사진이나 카메라 영상은/)).toBeVisible();
  expect(devices).toEqual([]);
  expect(errors).toEqual([]);
  await page.getByRole("banner").getByRole("link",{name:"관리자 로그인"}).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading",{name:"관리자 로그인"})).toBeVisible();
  if (await page.getByRole("heading",{name:"기관 관리자 로그인",exact:true}).isVisible()) {
    // The public host asks for an organization first and links back to /.
    await expect(page.getByRole("textbox",{name:"기관 주소"})).toBeVisible();
    await page.getByRole("link",{name:"MVPASS 홈"}).click();
    await expect(page).toHaveURL("/");
  } else {
    await page.getByRole("link",{name:"MovePass 서비스 소개"}).click();
    await expect(page).toHaveURL(/\/home$/);
  }
  await expect(page.getByRole("heading",{level:1})).toContainText("두 손 가볍게.");
});

test("모바일 첫 사진이 주소창 아래 실제 보이는 높이를 채우고 슬로건과 기기가 겹치지 않는다", async ({page, browserName}) => {
  await page.setViewportSize({width:402,height:780});
  await page.goto("/home");
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","start");
  await page.evaluate(() => document.fonts.ready);
  const session = browserName === "chromium" ? await page.context().newCDPSession(page) : null;
  for (const [width,height,bars] of [[402,780,90],[402,690,0],[390,844,84],[375,667,0],[320,568,0],[430,932,76],[390,600,0],[520,740,0],[844,390,40]] as const) {
    await page.setViewportSize({width,height});
    await session?.send("Emulation.setSmallViewportHeightDifferenceOverride",{difference:bars});
    const box = await page.evaluate(async ()=>{
      const image = document.querySelector<HTMLImageElement>(".mp-lobby")!;
      await image.decode();
      const rect = (selector:string) => document.querySelector(selector)!.getBoundingClientRect();
      const title = rect(".mp-copy h1");
      return {
        stage:rect(".mp-stage").bottom, photo:rect(".mp-lobby").bottom,
        top:title.top, gap:rect(".mp-screen").top-title.bottom,
        unit:rect(".mp-hardware").width, photoWidth:rect(".mp-lobby").width,
        bottom:rect(".mp-screen").bottom, width:document.documentElement.scrollWidth,
      };
    });
    expect(box.stage).toBeGreaterThanOrEqual(height - 1);
    expect(box.photo).toBeGreaterThanOrEqual(height - 1);
    expect(box.width).toBe(width);
    if (height > width) {
      expect(box.top).toBeGreaterThan(63 + .09 * height);
      expect(box.unit/box.photoWidth).toBeGreaterThanOrEqual(1.099);
      expect(box.unit/box.photoWidth).toBeLessThan(1.17);
      expect(box.gap).toBeGreaterThan(40);
      expect(box.bottom).toBeLessThan(height);
    }
  }
});

test("세로 전용 사진, 모바일 메뉴, 동작 줄이기와 가로 영역을 확인한다",async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  const photos: string[] = [];
  page.on("request", r => { if (r.url().includes("/product/reception")) photos.push(new URL(r.url()).pathname); });
  await page.goto("/home");
  await expect(page.locator(".mp-lobby")).toHaveJSProperty("naturalWidth",940);
  expect(photos).toEqual(["/product/reception-tall.webp"]);
  await expect(page.locator(".mp-stage")).toHaveCSS("position","relative");
  const menu=page.getByRole("button",{name:"메뉴 열기"});
  await menu.click();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await menu.click();
  await page.locator("#site-menu").getByRole("link",{name:"자주 묻는 질문"}).click();
  await expect(menu).toHaveAttribute("aria-expanded","false");
  for (const [width,height] of [[320,668],[390,844],[620,720],[768,1024],[1024,768],[1440,900]] as const) {
    await page.setViewportSize({width,height});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
});

test("작은 화면에서 합성 얼굴 대조의 성공률과 보류를 포함한 측정 조건을 표시한다", async ({page}) => {
  for (const [width,height] of [[320,568],[390,844],[844,390]] as const) {
    await page.setViewportSize({width,height});
    await page.goto("/home#kiosk");
    await expect(page.locator("html")).toHaveCSS("scroll-behavior","auto");
    await expect(page.locator("#kiosk")).toContainText("깊이 센서를 지원하는 기기");
    const stat = page.locator(".mp-match-rate");
    await expect(stat.locator("strong")).toHaveText("99.967%");
    await expect(stat).toContainText("264,624건 테스트 중");
    await expect(stat.locator("small")).toContainText("3D 합성 얼굴 대조 · 성공률 99.8% 이상인 9개 조건");
    await expect(stat.locator("small")).toContainText("전체 16개 조건 97.571% · 432,816건");
    await stat.evaluate(el => el.scrollIntoView({behavior:"instant", block:"center"}));
    await expect(stat).toBeInViewport({ratio:.99});
    await expect(stat.locator("small")).toBeInViewport({ratio:.99});
    await expect(stat.locator("strong")).toHaveCSS("color","rgb(132, 181, 255)");
    expect(await stat.evaluate(node=>parseFloat(getComputedStyle(node.querySelector("strong")!).fontSize) >
      parseFloat(getComputedStyle(node).fontSize))).toBe(true);
    await stat.getByRole("button",{name:"얼굴 대조 테스트 결과"}).click();
    const method = page.getByRole("dialog",{name:"얼굴 대조 테스트 결과"});
    await expect(method.locator(":scope > dl dd")).toHaveText([
      "48,788 / 48,850 99.873%", "215,749 / 215,774 99.988%", "264,537 / 264,624 99.967%", "422,301 / 432,816 97.571%"
    ]);
    for (const note of ["결과를 확인한 뒤", "87건은 실패", "반복 대조", "2,112건은 전체 성공률 계산에서 제외"]) {
      await expect(method).toContainText(note);
    }
    const tablet = method.locator("details");
    await expect(tablet).toHaveJSProperty("open", false);
    await expect(method).toHaveJSProperty("scrollTop", 0);
    await tablet.locator("summary").click();
    await expect(tablet).toHaveJSProperty("open", true);
    await expect(tablet.locator("dl")).toBeVisible();
    await expect(tablet.getByRole("definition")).toHaveText([
      "4,010 / 4,032 99.45%", "21,225 / 21,240 99.93%", "25,235 / 25,272 99.85%"
    ]);
    for (const note of ["Android 에뮬레이터", "보급형 갤럭시 태블릿 모의 시험", "1.1m", "216개 장면", "117개 명단", "측정 범위에 포함되지 않아요"]) {
      await expect(method).toContainText(note);
    }
    expect(await method.evaluate(el => el.scrollWidth <= el.clientWidth+1)).toBe(true);
    await method.evaluate(el => {el.scrollTop=el.scrollHeight;});
    const close = method.getByRole("button",{name:"닫기"});
    await expect(close).toBeInViewport({ratio:.99});
    await close.click();
    await expect(method).toBeHidden();
    await expect(stat).toBeInViewport({ratio:.99});
  }
});

test("출석 외 서비스별 FAQ와 큰 푸터 로고·슬로건을 두 페이지에서 확인한다",async ({page})=>{
  // Compile both routes before opening the WebKit session so dev HMR does not reload an in-flight navigation.
  await page.request.get("/pricing");
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/home#faq");
  const faq=page.locator("#faq");
  await expect(faq.locator("summary")).toHaveCount(8);
  await expect(faq.locator("summary").filter({hasText:/얼굴인식은 어떤 등급|출석과 예약 이용|대여한 물품|장소 대관은/})).toHaveCount(0);
  for(const [title,detail] of [
    ["QR 출석","키오스크 카메라"],["행사 신청","행사별 명단"],["회원가입","필수 여부"],
    ["인터넷","오프라인"],["얼굴 사진","암호화"],["자료를 출력","지정 서식 Excel"],
    ["기능을 추가","협의"],["구매 비용","부가세"],
  ] as const) {
    await faq.locator("summary").filter({hasText:title}).click();
    await expect(faq.locator("details[open] p")).toContainText(detail);
  }
  for(const path of ["/home","/pricing"]){
    if(path==="/pricing") {
      const link=faq.getByRole("link",{name:"가격 안내"});
      await expect(link).toHaveAttribute("href","/pricing");
      await link.evaluate(node=>node.scrollIntoView({behavior:"instant",block:"center"}));
      await expect(link).toBeInViewport();
      await link.click();
      await page.waitForURL("**/pricing",{timeout:15000});
    }
    await expect(page).toHaveURL(new RegExp(path));
    const footer=page.getByRole("contentinfo");
    for(const width of [320,390,768,1440]){
      await page.setViewportSize({width,height:820});
      const logo=await footer.locator(".mp-footer-brand img").boundingBox();
      const motto=await footer.locator(".mp-slogan").boundingBox();
      expect(logo!.width).toBeGreaterThanOrEqual(width<=800?154:190);
      expect(motto!.y).toBeGreaterThan(logo!.y+logo!.height);
      expect(await footer.locator(".mp-slogan").evaluate(n=>parseFloat(getComputedStyle(n).fontSize))).toBeGreaterThanOrEqual(17);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    }
  }
});

test("보고서는 Excel 시트만 보여주고 PDF 지원은 문구로 안내한다",async ({page})=>{
  await page.goto("/home");
  await page.locator("#site-menu").getByRole("link",{name:"서비스 소개"}).click();
  await expect(page).toHaveURL(/#overview$/);
  const section=page.locator("#overview");
  await expect(section.locator(".mp-chart-track .mp-intro-stage")).toHaveCSS("opacity","1");
  await expect(section.locator(".mp-book-track .mp-intro-stage")).toHaveCSS("opacity","1");
  await expect(section).toContainText("행사 참가자 정보");
  await expect(section).toContainText("협의 후 추가");
  await expect(section.getByRole("link",{name:"맞춤 기능 문의"})).toHaveAttribute("href","/contact?topic=custom");
  const report=section.locator(".mp-report");
  await expect(report).toHaveAttribute("data-format","Excel");
  await expect(report.locator("a, [download], iframe, object, embed")).toHaveCount(0);
  await expect(report.locator(".mp-tools")).toHaveCSS("display","flex");
  await expect(report.locator(".mp-workbook")).toContainText("청소년센터 ·");
  await expect(section.locator("video")).toHaveCount(0);
  await expect(section.getByRole("button",{name:"PDF"})).toHaveCount(0);
  await expect(section.locator("#report-sample .mp-story-words > span")).toHaveText("Excel & PDF");
  await expect(report.getByRole("button",{name:"분기 실적"})).toHaveAttribute("aria-pressed","true");
  await expect(report.locator(".mp-formula")).toContainText("=SUM(B3:D3)");
  await report.getByRole("button",{name:"참가자 명단"}).click();
  await expect(report.locator("tbody tr")).toHaveCount(12);
  await expect(report.locator(".mp-redaction")).toHaveCount(48);
  await expect(report).not.toContainText(/010-?\d{4}-?\d{4}/);
  await expect(report.locator(".mp-column-names th")).toHaveText(["번호","이름","연락처","거주지","연령","성별"]);
  await report.getByRole("button",{name:"연령·성별"}).click();
  await expect(report.locator("tbody td:not([aria-hidden]):first-of-type,tbody td[aria-hidden] + td"))
    .toHaveText(["7세 이하","초등","중등","고등","20~24","25세 이상","합계"]);
  await expect(report.locator("tbody tr:last-child td:not([aria-hidden])")).toHaveText(["합계","6","6","12"]);
  await report.getByRole("button",{name:"분기 실적"}).click();
  await expect(report.locator("tbody tr")).toHaveCount(12);
  await expect(report.locator("tbody [data-subtotal] td:last-child")).toHaveText(["3,408","439","126","214"]);
});

test("가로형 보고서의 리본, 셀과 시트가 화면 크기와 관계없이 겹치지 않는다",async ({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/home#overview");
  await page.evaluate(()=>document.fonts.ready);
  const section=page.locator("#overview");
  for(const [width,height] of [[1440,900],[1366,768],[844,390],[768,1024],[390,844],[320,568]] as const) {
    await page.setViewportSize({width,height});
    let tabHeight: number | undefined;
    for(const name of ["분기 실적","참가자 명단","연령·성별"]) {
      await section.getByRole("button",{name,exact:true}).click();
      const heightFromTop=await section.locator(".mp-sheet-tabs").evaluate(el=>el.getBoundingClientRect().top-el.parentElement!.getBoundingClientRect().top);
      tabHeight ??= heightFromTop;
      expect(heightFromTop).toBeCloseTo(tabHeight, 0);
      const layout=await section.evaluate(root=>{
        const el=(name:string)=>root.querySelector<HTMLElement>(name)!;
        const sheet=el(".mp-paper");
        const rect=(name:string)=>el(name).getBoundingClientRect();
        return {
          mirrored:innerWidth<=800
            ? rect(".mp-dossier").bottom<=rect("#report-sample h3").top && rect("#overview-title").bottom<=rect(".mp-totals").top
            : rect("#report-sample h3").right<=rect(".mp-dossier").left && rect(".mp-totals").right<=rect("#overview-title").left,
          landscape:rect(".mp-dossier").width>rect(".mp-dossier").height,
          titleRow:!root.querySelector(".mp-workbook") || rect(".mp-workbook").height<rect(".mp-dossier").height/8,
          visible:rect(".mp-paper table").bottom<=rect(".mp-sheet-note").top+1
            &&rect(".mp-sheet-note").bottom<=rect(".mp-sheet-tabs").top+1
            &&rect(".mp-sheet-tabs").bottom<=rect(".mp-dossier").bottom+1,
          fits:sheet.scrollHeight<=sheet.clientHeight+2 && document.documentElement.scrollWidth<=innerWidth
            &&[...sheet.querySelectorAll("td,th")].every(cell=>cell.scrollWidth<=cell.clientWidth+1),
        };
      });
      expect(layout,[width,height,name].join(" ")).toEqual({mirrored:true,landscape:true,titleRow:true,visible:true,fits:true});
    }
  }
});

test("상단의 기능 메뉴는 키보드로 열고 닫을 수 있고 모바일 가격표에서도 바로 이동한다",async ({page})=>{
  await page.goto("/home");
  const nav=page.locator("#site-menu");
  const features=nav.getByRole("button",{name:"주요 기능"});
  await expect(nav.getByRole("link")).toHaveText(["서비스 소개","가격 안내","자주 묻는 질문"]);
  await expect(features).toBeEnabled();
  await features.press("Enter");
  await expect(features).toHaveAttribute("aria-expanded","true");
  await expect(nav.locator("#feature-links a")).toHaveText(["키오스크","관리자 기능"]);
  await features.press("ArrowDown");
  await expect(nav.getByRole("link",{name:"키오스크"})).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(nav.getByRole("link",{name:"관리자 기능"})).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(features).toBeFocused();
  await expect(features).toHaveAttribute("aria-expanded","false");
  await features.click();
  await page.mouse.click(50,400);
  await expect(features).toHaveAttribute("aria-expanded","false");
  await page.setViewportSize({width:390,height:844});
  await page.goto("/pricing");
  await page.getByRole("button",{name:"메뉴 열기"}).click();
  await features.click();
  await nav.getByRole("link",{name:"관리자 기능"}).click();
  await expect(page).toHaveURL(/\/home#console$/);
  await expect(page.locator("#console h2")).toBeInViewport();
  await expect(nav).toBeHidden();
});

test("짧은 화면에서도 권장 사양과 설치 안내까지 스크롤할 수 있다", async ({page}) => {
  // Compile the destination before interacting so dev HMR cannot reload the outgoing page.
  expect((await page.request.get("/guide")).ok()).toBeTruthy();
  for (const size of [{width:915,height:412}, {width:320,height:568}]) {
    await page.setViewportSize(size);
    await page.goto("/home");
    await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","start");
    const section = page.locator("#tablets");
    await section.locator(".mp-specs").evaluate(el=>el.scrollIntoView({behavior:"instant",block:"center"}));
    const guide = section.getByRole("link",{name:"기기별 설치 조건과 출석 방법"});
    await expect(guide).toBeInViewport({ratio:.99});
    await expect(section.locator(".mp-specs ul")).toBeInViewport({ratio:.99});
    await expect(guide).toHaveAttribute("href","/guide#check-in");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(size.width);
    await guide.click();
    await expect(page).toHaveURL(/\/guide#check-in$/);
    await expect(page.locator("#check-in h2")).toBeInViewport();
    const platforms = page.locator("#check-in dl");
    await expect(platforms).toContainText("사전에 등록");
    await expect(platforms).toContainText("하드웨어 기반 키 저장소");
    await expect(platforms).toContainText("MVPASS.exe");
    await expect(page.locator("#check-in")).toContainText("USB QR 스캐너");
  }
});

test("구간 탐색과 관리자 예시가 세로 스크롤과 역방향 이동을 따라간다", async ({page}) => {
  await page.goto("/");
  const nav = page.locator(".mp-rail");
  const admin = nav.locator('[href="#console"]');
  await admin.hover();
  await expect(admin.locator("b")).toHaveCSS("opacity", "1");
  await admin.click();
  await expect(admin).toHaveAttribute("aria-current","location");
  const section = page.locator("#console");
  for (const index of [0,1,2,1,0]) {
    await section.locator("article").nth(index).evaluate(el=>el.scrollIntoView({behavior:"instant",block:"center"}));
    await expect(section).toHaveAttribute("data-index",String(index));
    await expect(section.locator(".mp-console-demo img").nth(index)).toHaveCSS("opacity","1");
  }
  await page.setViewportSize({width:390,height:844});
  await expect(section.locator(".mp-console-demo")).toBeHidden();
  for (const index of [0,1,2,1,0]) {
    await section.evaluate((el,i)=>{
      const stage=el.querySelector<HTMLElement>("[data-demo]")!;
      const top=el.getBoundingClientRect().top-parseFloat(getComputedStyle(stage).top);
      scrollBy({top:top+(el.getBoundingClientRect().height-stage.offsetHeight)*(i+.5)/3,behavior:"instant"});
    },index);
    await expect(section).toHaveAttribute("data-index",String(index));
    await expect(section.locator("article").nth(index)).toHaveCSS("opacity","1");
    await expect(section.locator("figure").nth(index)).toBeInViewport({ratio:.99});
    await expect(section.locator("h2")).toBeInViewport({ratio:.99});
  }
  await page.emulateMedia({reducedMotion:"reduce"});
  for (const figure of await section.locator("figure").all()) {
    await expect(figure).toContainText("이페이스 · 예시 데이터");
    await expect(figure).toBeVisible();
    expect(await figure.evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(390);
  }
});

const deskVideo = /\/product\/(desk|classic|portrait)-\d+\.mp4(?:\?.*)?$/;

for (const [width,height,source] of [[1440,880,"desk-1920"],[1988,1257,"desk-1920"],[1024,768,"classic-1440"],[390,844,"portrait-960"],[844,390,"desk-960"]] as const) {
  test("키오스크와 운영 기록 영상을 앞뒤로 탐색한다 · "+width, async ({page})=>{
    await page.setViewportSize({width,height});
    const sources: string[] = [];
    page.on("request",req=>{if(deskVideo.test(req.url())) sources.push(new URL(req.url()).pathname);});
    await page.goto("/");
    const section = page.locator("#desk");
    const clip = section.locator("video");
    test.skip(!await clip.evaluate(el=>(el as HTMLVideoElement).canPlayType("video/mp4")), "H.264 미지원");
    await expect(page.locator("#start [data-pin]")).toHaveAttribute("data-state","start");
    expect(sources).toEqual([]);
    for (const [position,seconds,cue] of [
      [.2,2.67,"checkin"],[.4,7.33,"transfer"],[.54,10.58,"total"],
      [.7,14.3,"search"],[.89,18.72,"export"],[.4,7.33,"transfer"],[.2,2.67,"checkin"],
    ] as const) {
      await section.evaluate((el,step)=>{
        scrollBy({top:el.getBoundingClientRect().top + (el.clientHeight-innerHeight)*step,behavior:"instant"});
      },position);
      await expect(page.locator(".mp-header")).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
      await expect.poll(()=>clip.evaluate(el=>el.getBoundingClientRect().top)).toBeCloseTo(0,0);
      await expect(section).toHaveAttribute("data-full","");
      if (width>height) {
        await expect(clip).toHaveCSS("object-fit","cover");
        await expect.poll(()=>clip.evaluate(el=>el.getBoundingClientRect().height)).toBeCloseTo(height,0);
      }
      await expect.poll(()=>clip.evaluate(el=>{
        const video=el as HTMLVideoElement;
        return video.seeking ? -1 : video.currentTime;
      })).toBeCloseTo(seconds,1);
      await expect(section).toHaveAttribute("data-cue",cue);
      // In the wide transfer shot the name and time are on the animated receipt.
      if (cue !== "transfer" || height > width) {
        const caption = section.locator('[data-cue="'+cue+'"]');
        await expect(caption).toHaveCSS("opacity","1");
        await expect(caption).toBeInViewport({ratio:.99});
      }
    }
    expect(await clip.evaluate(el=>(el as HTMLVideoElement).duration)).toBeCloseTo(20.03,1);
    await expect(clip).toHaveJSProperty("paused",true);
    expect(sources).toEqual(["/product/"+source+".mp4"]);
  });
}

test("기기 연동 바로가기는 제목에서 열리고 회전하면 해당 비율의 영상으로 교체한다", async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto("/#desk");
  const section=page.locator("#desk");
  const clip=section.locator("video");
  test.skip(!await clip.evaluate(el=>(el as HTMLVideoElement).canPlayType("video/mp4")), "H.264 미지원");
  await expect(section.locator("h2")).toBeInViewport({ratio:.99});
  await expect.poll(()=>clip.evaluate(el=>(el as HTMLVideoElement).videoHeight)).toBe(1280);
  for (const [width,height,videoHeight] of [[844,390,540],[390,844,1280]] as const) {
    await page.setViewportSize({width,height});
    await section.evaluate(el=>el.scrollIntoView({behavior:"instant"}));
    await expect.poll(()=>clip.evaluate(el=>(el as HTMLVideoElement).videoHeight)).toBe(videoHeight);
    await expect(section.locator("h2")).toBeInViewport({ratio:.99});
    await expect(section).not.toHaveAttribute("data-full","");
    await expect(clip).toHaveJSProperty("currentTime",0);
  }
});

test("동작 줄이기에서는 영상 다운로드 없이 다섯 장면의 설명을 읽을 수 있다", async ({page})=>{
  const sources: string[] = [];
  page.on("request",req=>{if (deskVideo.test(req.url())) sources.push(req.url());});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/#desk");
  await expect(page.locator("#desk .mp-film")).toHaveAttribute("data-still","");
  await expect(page.locator("#desk-title")).toBeInViewport({ratio:.99});
  await expect.poll(()=>page.locator("#desk-title").evaluate(el=>el.getBoundingClientRect().top)).toBeGreaterThan(await page.locator(".mp-header").evaluate(el=>el.clientHeight));
  await expect(page.locator("#desk video")).not.toHaveAttribute("src",/.+/);
  await expect(page.locator("#desk h3")).toHaveCount(5);
  for (const caption of await page.locator("#desk [data-cue]").all()) {
    await expect(caption).toBeVisible();
    await expect(caption).toHaveCSS("opacity","1");
  }
  await expect(page.locator("#desk > div")).toHaveCSS("position","relative");
  expect(sources).toEqual([]);
});

test("영상이 늦게 도착해도 포스터에는 검색 자막이 나오지 않고 로딩 후 현재 위치를 따라간다", async ({page})=>{
  const {promise,resolve} = Promise.withResolvers<void>();
  await page.route(deskVideo,async route=>{
    await promise;
    await route.continue();
  });
  await page.goto("/");
  const section=page.locator("#desk");
  test.skip(!await section.locator("video").evaluate(el=>(el as HTMLVideoElement).canPlayType("video/mp4")), "H.264 미지원");
  try {
    await section.evaluate(el=>{
      scrollBy({top:el.getBoundingClientRect().top+(el.clientHeight-innerHeight)*.7,behavior:"instant"});
    });
    await expect(section).toHaveAttribute("data-full","");
    await expect(section.locator('[data-cue="checkin"]')).toHaveCSS("opacity","1");
    await expect(section.locator('[data-cue="search"]')).toHaveCSS("opacity","0");
  } finally {
    resolve();
  }
  await expect(section).toHaveAttribute("data-cue","search");
  await expect.poll(()=>section.locator("video").evaluate(el=>(el as HTMLVideoElement).currentTime)).toBeCloseTo(14.3,1);
});

test("영상 요청이 실패하면 다시 고정하지 않고 정지 화면과 설명을 유지한다", async ({page})=>{
  let attempts = 0;
  await page.route(deskVideo,route=>{
    attempts++;
    return route.fulfill({status:503,body:"Unavailable"});
  });
  await page.goto("/");
  const section=page.locator("#desk");
  await section.evaluate(el=>el.scrollIntoView({behavior:"instant"}));
  await expect(section.locator(".mp-film")).toHaveAttribute("data-still","");
  await expect(section.locator("video")).toHaveAttribute("poster",/desk\.webp/);
  await page.evaluate(()=>scrollTo({top:0,behavior:"instant"}));
  await expect(section).not.toBeInViewport();
  await section.evaluate(el=>el.scrollIntoView({behavior:"instant"}));
  await expect(section).toBeInViewport();
  await expect(section.locator(".mp-film")).toHaveAttribute("data-still","");
  await expect(section.locator("h3:visible")).toHaveCount(5);
  await expect(section.locator(":scope > div")).toHaveCSS("position","relative");
  expect(attempts).toBe(1);
});

test("정책 페이지에서 언어를 바꿔도 같은 문서와 운영사 링크를 유지한다", async ({page})=>{
  // In development, compiling another localized entry may reload the current WebKit page.
  for (const prefix of ["/en","/zh","/ja"]) await page.request.get(prefix+"/policies/privacy");
  await page.goto("/policies/privacy?from=home");
  for (const [code, name] of [["en","English"],["zh","简体中文"],["ja","日本語"],["ko","한국어"]] as const) {
    const picker=page.locator(".mp-language");
    await expect(picker).toBeEnabled();
    await picker.click();
    await page.getByRole("option",{name,exact:true}).click();
    await expect(page).toHaveURL((code==="ko"?"":"/"+code)+"/policies/privacy?from=home");
    await expect(page.locator("html")).toHaveAttribute("lang",code);
    await expect(page.locator("footer .mp-efface")).toHaveAttribute("href","https://efface.dev");
    await expect(page.locator("main h1")).toBeVisible();
  }
});

test("첫 화면은 가만히 있을 때 시작 상태를 유지하고 스크롤을 되돌리면 초기화된다", async ({page}) => {
  await page.clock.install();
  await page.goto("/");
  const hero = page.locator("#start .mp-stage");
  await expect(hero).toHaveAttribute("data-state","start");
  await page.clock.fastForward(5000);
  await expect(hero).toHaveAttribute("data-state","start");
  await expect(hero.locator(".mp-verified")).toHaveCSS("opacity","0");
  const travel = await hero.evaluate(el=>el.parentElement!.offsetHeight-el.getBoundingClientRect().height);
  expect(travel).toBeGreaterThan(0);
  await page.evaluate(y=>scrollTo({top:y*.35,behavior:"instant"}),travel);
  await expect(hero.locator(".mp-face-touch")).toHaveCSS("opacity","1");
  await expect(hero.locator(".mp-verified")).toHaveCSS("opacity","0");
  await page.evaluate(y=>scrollTo({top:y*.65,behavior:"instant"}),travel);
  await expect.poll(()=>hero.evaluate(el=>el.style.getPropertyValue("--zoom"))).toBe("1.2100");
  expect(await hero.evaluate(el=>el.getBoundingClientRect().top)).toBe(0);
  await expect(hero.locator(".mp-verified")).toHaveCSS("opacity","1");
  await page.evaluate(()=>scrollTo({top:0,behavior:"instant"}));
  await expect(hero).toHaveAttribute("data-state","start");
  await expect(hero.locator(".mp-verified")).toHaveCSS("opacity","0");
});

test("분기 예시 합계는 보고서와 같고 권장 사양은 영상 하단에 표시한다", async ({page})=>{
  await page.goto("/#overview");
  const values = await page.locator(".mp-totals dd").allTextContents();
  expect(values).toEqual(["3,408","439","126","214"]);
  await page.getByRole("button",{name:"분기 실적"}).click();
  await expect(page.locator(".mp-paper tbody [data-subtotal] td:last-child")).toHaveText(values);
  const section = page.locator("#tablets");
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:820});
    const specs=section.locator("[data-take] .mp-specs");
    await expect(specs.locator("li")).toHaveText([/iOS.*16/,/Android 10/,/Windows 10/]);
    await expect(specs).toHaveCSS("color","rgb(255, 255, 255)");
    await expect(section.getByRole("button")).toHaveCount(3);
    await expect(section.locator("[aria-pressed=true]")).toHaveCount(1);
    expect(await section.evaluate(el=>{
      const stage=el.querySelector("[data-take]")!.getBoundingClientRect();
      const video=el.querySelector("video")!.getBoundingClientRect();
      const specs=el.querySelector(".mp-specs")!.getBoundingClientRect();
      const text=el.querySelector(".mp-specs ul")!.getBoundingClientRect();
      // The requirements are on the desk, below the display, inside the film.
      return video.top+video.height*.815 <= text.top+1 && specs.bottom<=stage.bottom+1 &&
        video.height>150 && video.left>=stage.left-1 && video.right<=stage.right+1;
    })).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
});

for (const [width,height] of [[1440,880],[390,844]] as const) {
  test("보고서·기기·등록은 스크롤에 맞춰 정방향과 역방향으로 움직인다 · "+width, async ({page})=>{
    await page.setViewportSize({width,height});
    await page.goto("/");
    const films = page.locator("[data-take] video");
    await expect(films).toHaveCount(2);
    const chart = page.locator(".mp-chart-track");
    const bar = chart.locator(".mp-months i").last();
    for (const progress of [0,1,0]) {
      await chart.evaluate((el,p)=>{
        const travel = el.getBoundingClientRect().height - el.firstElementChild!.getBoundingClientRect().height;
        scrollBy({top:el.getBoundingClientRect().top + travel*p, behavior:"instant"});
      },progress);
      await expect.poll(()=>bar.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).m22))
        .toBeCloseTo(progress ? 1 : .12, 2);
    }
    const book = page.locator("#report-sample");
    for (const progress of [0,1,0]) {
      await book.evaluate((el,p)=>{
        const travel = el.getBoundingClientRect().height - el.firstElementChild!.getBoundingClientRect().height;
        scrollBy({top:el.getBoundingClientRect().top + travel*p, behavior:"instant"});
      },progress);
      await expect.poll(()=>book.locator(".mp-intro-stage").evaluate(el=>parseFloat(getComputedStyle(el).getPropertyValue("--fill"))))
        .toBeCloseTo(progress, 2);
    }
    test.skip(!await films.first().evaluate(el=>(el as HTMLVideoElement).canPlayType("video/mp4")), "H.264 미지원");
    for (const stage of await page.locator("[data-take]").all()) {
      const clip = stage.locator("video");
      const registration = await stage.evaluate(el=>el.classList.contains("mp-register"));
      const shots = new Map<number, [string, RegExp]>([
        [0,["approach",/처음 한 번만/]], [.13,["tap",/처음 한 번만/]],
        [.26,["lens",/카메라를/]], [.40,["landmarks",/카메라를/]],
        [.53,["depth",/얼굴의 깊이도/]], [.65,["angles",/고개를 천천히/]],
        [.85,["complete",/다음부터는/]], [1,["complete",/다음부터는/]],
      ]);
      for (const progress of registration ? [...shots.keys(),.13] : [.1,.54,1,.23]) {
        await stage.evaluate((el,p)=>{
          const track = el.parentElement!;
          const top = track.getBoundingClientRect().top - parseFloat(getComputedStyle(el).top);
          scrollBy({top:top + (track.offsetHeight - el.getBoundingClientRect().height)*p,behavior:"instant"});
        },progress);
        await expect(stage).toHaveAttribute("data-loaded","");
        await expect(page.locator(".mp-header")).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
        if (registration) await expect(page.locator(".mp-header")).toHaveAttribute("data-dark","");
        else await expect(page.locator(".mp-header")).not.toHaveAttribute("data-dark","");
        await expect(clip).toBeInViewport({ratio:.8});
        if (registration) {
          const [shot, title] = shots.get(progress)!;
          await expect(stage).toHaveAttribute("data-phase",shot);
          await expect(stage.locator('[data-shot="'+shot+'"]')).toHaveCSS("opacity","1");
          await expect(stage.locator("h2")).toHaveAccessibleName(title);
          await expect(stage.locator("h2 span:visible")).toHaveCount(1);
          await expect(stage.locator("h2 span:visible")).toHaveCSS("color","rgb(255, 255, 255)");
          await expect(stage.locator(".mp-in-person p span:visible")).toHaveCount(1);
          await expect(clip).toHaveJSProperty("videoWidth", width <= 960 ? 832 : 1152);
        } else {
          const cue = progress === 1 ? "kiosk" : progress === .54 ? "phone" : "tablet";
          const title = {tablet:"쓰던 태블릿에",phone:"행사장에선",kiosk:"로비에서 바로"}[cue];
          await expect(stage).toHaveAttribute("data-device",cue);
          await expect(stage.locator("h2")).toHaveAccessibleName(new RegExp(title));
          await expect(stage.locator("h2 span:visible")).toHaveCount(1);
          await expect(stage.locator("h2 span:visible")).toHaveCSS("color","rgb(20, 25, 31)");
          await expect(stage.locator('[data-jump="'+cue+'"]')).toHaveAttribute("aria-pressed","true");
          await expect(clip).toHaveJSProperty("videoWidth", width <= 960 ? 1000 : 1800);
        }
        const expected = Math.min(1,progress/.96);
        await expect.poll(()=>clip.evaluate(el=>{
          const movie = el as HTMLVideoElement;
          return movie.seeking || !movie.paused ? -1 : movie.currentTime / movie.duration;
        })).toBeCloseTo(expected,1);
        if (registration) {
          await expect.poll(()=>stage.evaluate(node=>{
            const movie = node.querySelector("video")!;
            const meter = node.querySelector(".mp-scan-progress i")!;
            const shown = new DOMMatrix(getComputedStyle(meter).transform).m11;
            const target = Math.min(1, Math.round(movie.currentTime * 30) / 366);
            return Math.abs(shown - target);
          })).toBeLessThan(.001);
        }
      }
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  });
}

test("동작 줄이기는 추가 영상 없이 문서와 기기 사양, 출석 예시를 유지한다", async ({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});
  const sources:string[]=[];
  page.on("request",req=>{if(new URL(req.url()).pathname.endsWith(".mp4")) sources.push(req.url());});
  await page.goto("/");
  for (const stage of await page.locator("[data-take]").all()) {
    await stage.scrollIntoViewIfNeeded();
    await expect(stage).not.toHaveCSS("position","sticky");
    await expect(stage.locator("video")).not.toHaveAttribute("src",/.+/);
  }
  expect(sources).toEqual([]);
  await expect(page.locator("#kiosk video")).toHaveAttribute("poster",/enroll\.webp/);
  await expect(page.locator('#kiosk [data-shot="landmarks"]')).toHaveCSS("opacity","1");
  await expect(page.locator("#tablets video")).toHaveAttribute("poster",/hardware\.webp/);
  await expect(page.locator("#tablets h2")).toHaveAccessibleName(/쓰던 태블릿에/);
});

test("얼굴 등록 영상을 불러오지 못하면 특징점 이미지로 전환하고 다시 요청하지 않는다", async ({page})=>{
  let attempts = 0;
  await page.route(/enroll(-small)?\.mp4/,route=>{
    attempts++;
    return route.fulfill({status:503});
  });
  await page.goto("/#kiosk");
  const stage=page.locator("#kiosk [data-take]");
  await expect(stage).toHaveAttribute("data-still","");
  await expect(stage.locator("video")).toHaveAttribute("poster",/enroll\.webp/);
  await expect(stage.locator('[data-shot="landmarks"]')).toHaveCSS("opacity","1");
  await expect(stage.locator('[data-shot="approach"]')).toHaveCSS("opacity","0");
  await page.evaluate(()=>scrollTo({top:0,behavior:"instant"}));
  await expect(stage).not.toBeInViewport();
  await page.locator("#kiosk").evaluate(el=>el.scrollIntoView({behavior:"instant"}));
  await expect(stage).toBeInViewport();
  await expect(page.locator(".mp-header")).toHaveAttribute("data-dark","");
  await expect(stage).toHaveAttribute("data-still","");
  expect(attempts).toBe(1);
});

test("기기 영상이 실패해도 정지 화면을 바꾸고 같은 영상을 다시 요청하지 않는다", async ({page})=>{
  let attempts = 0;
  await page.route(/hardware(-small)?\.mp4/,route=>{
    attempts++;
    return route.fulfill({status:503});
  });
  await page.goto("/#tablets");
  const stage=page.locator("#tablets [data-take]");
  await expect(stage).toHaveAttribute("data-still","");
  await expect(stage.locator("video")).toHaveAttribute("poster",/hardware\.webp/);
  await expect(stage.locator("h2")).toHaveAccessibleName(/쓰던 태블릿에/);
  await stage.getByRole("button",{name:"스마트폰"}).click();
  await expect(stage.locator("video")).toHaveAttribute("poster",/hardware-phone\.webp/);
  await page.evaluate(()=>scrollTo({top:0,behavior:"instant"}));
  await expect(stage).not.toBeInViewport();
  await stage.evaluate(el=>el.scrollIntoView({behavior:"instant"}));
  await expect(stage).toBeInViewport();
  await expect(stage.locator("video")).toHaveAttribute("poster",/hardware-phone\.webp/);
  expect(attempts).toBe(1);
});

test("기기 버튼은 표시된 시점에 맞춰 바뀌고 회전 뒤에도 키보드로 선택할 수 있다",async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto("/#tablets");
  const section = page.locator("#tablets [data-take]");
  const movie = section.locator("video");
  const select = async (id:string,frame:number)=>{
    const button=section.locator('[data-jump="'+id+'"]');
    await button.press("Enter");
    await expect(button).toHaveAttribute("aria-pressed","true");
    await expect(button).toBeFocused();
    await expect(section.locator("[aria-pressed=true]")).toHaveCount(1);
    await expect(section).toHaveAttribute("data-device",id);
    await expect.poll(()=>movie.evaluate(el=>{
      const clip = el as HTMLVideoElement;
      return clip.seeking ? -1 : Math.round(clip.currentTime*30);
    })).toBeCloseTo(frame,0);
  };
  test.skip(!await movie.evaluate(el=>(el as HTMLVideoElement).canPlayType("video/mp4")), "H.264 미지원");
  await expect(section).toHaveAttribute("data-loaded","");
  await expect(movie).toHaveAttribute("poster",/hardware-open\.webp/);
  await expect(movie).toHaveJSProperty("videoHeight",1000);
  await select("phone",221);
  await select("kiosk",340);
  await page.setViewportSize({width:844,height:390});
  await expect(movie).toHaveJSProperty("videoWidth",1152);
  await expect(movie).toHaveJSProperty("videoHeight",722);
  await select("phone",221);
  await select("tablet",0);
  await expect(section.locator("h2")).toHaveAccessibleName(/쓰던 태블릿에/);
  await page.locator("#kiosk").evaluate(el=>el.scrollIntoView({behavior:"instant"}));
  await expect(section).toHaveAttribute("data-device","kiosk");
  await page.setViewportSize({width:390,height:844});
  await section.evaluate(el=>{
    const top=el.parentElement!.getBoundingClientRect().top-parseFloat(getComputedStyle(el).top);
    scrollBy({top,behavior:"instant"});
  });
  await expect(movie).toHaveJSProperty("videoWidth",1000);
  await expect(section).toHaveAttribute("data-device","tablet");
  await expect(movie).toHaveAttribute("poster",/hardware-open\.webp/);
});

test("장면 경계에서 멈추거나 되돌아가도 배경 전환은 끝나고 한 기기만 보인다", async ({page})=>{
  await page.goto("/#tablets");
  const stage = page.locator("#tablets [data-take]");
  test.skip(!await stage.locator("video").evaluate(el=>(el as HTMLVideoElement).canPlayType("video/mp4")), "H.264 미지원");
  await expect(stage).toHaveAttribute("data-loaded","");
  const blend = stage.locator("canvas");
  const goTo = async (frame:number) => stage.evaluate((el,f)=>{
    const track=el.parentElement!;
    const delta=track.getBoundingClientRect().top-parseFloat(getComputedStyle(el).top);
    scrollBy({top:delta+(track.offsetHeight-el.getBoundingClientRect().height)*.96*f/450, behavior:"instant"});
  },frame);
  await goTo(148);
  await expect.poll(()=>stage.locator("video").evaluate(el=>Math.round((el as HTMLVideoElement).currentTime*30))).toBe(148);
  await expect(blend).toBeHidden();
  await goTo(151);
  await expect(stage).toHaveAttribute("data-device","phone");
  await expect(blend).toBeVisible();
  await goTo(147);
  await expect(stage).toHaveAttribute("data-device","tablet");
  await expect(blend).toBeHidden();
  await expect(blend).toHaveJSProperty("width",0);
  await stage.locator('[data-jump="kiosk"]').click();
  await expect(blend).toBeVisible();
  await expect(stage).toHaveAttribute("data-device","kiosk");
  await expect(blend).toBeHidden();
  await expect(stage.locator("h2 span:visible")).toHaveCount(1);
});

test("모션을 줄여도 기기별 화면과 설명을 선택할 수 있다",async ({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});
  const requests: string[]=[];
  page.on("request",req=>{ if(/hardware.*\.mp4/.test(req.url())) requests.push(req.url()); });
  await page.setViewportSize({width:320,height:568});
  await page.goto("/#tablets");
  const stage = page.locator("#tablets [data-take]");
  await expect(stage).toHaveAttribute("data-still","");
  const top = await page.evaluate(()=>scrollY);
  await stage.getByRole("button", {name:"스마트폰"}).click();
  await expect(stage.locator("video")).toHaveAttribute("poster",/hardware-phone-small\.webp/);
  await expect(stage.locator("h2")).toHaveAccessibleName(/행사장에선/);
  await stage.getByRole("button", {name:"키오스크"}).click();
  await expect(stage.locator("video")).toHaveAttribute("poster",/hardware-kiosk-small\.webp/);
  await expect(stage.locator("h2")).toHaveAccessibleName(/로비에서 바로/);
  await expect(stage.locator(".mp-specs li:visible")).toHaveText([/Windows 10/]);
  expect(await page.evaluate(()=>scrollY)).toBe(top);
  expect(requests).toEqual([]);
});

test("월별 집계와 Excel 시연은 직접 선택한 항목을 유지한다",async ({page})=>{
  await page.goto("/");
  const chart=page.locator(".mp-chart-track");
  const book=page.locator("#report-sample");
  const seek=async (selector:string, progress:number)=>{
    await page.locator(selector).evaluate((track,p)=>{
      const travel=track.getBoundingClientRect().height-track.firstElementChild!.getBoundingClientRect().height;
      scrollBy({top:track.getBoundingClientRect().top+travel*p, behavior:"instant"});
    },progress);
  };
  await seek(".mp-chart-track",.36);
  await expect(chart.locator("dd")).toHaveText(["1,032","126","36","58"]);
  await seek(".mp-chart-track",.52);
  await expect(chart.locator("dd")).toHaveText(["1,128","145","42","74"]);
  await chart.getByRole("button",{name:"12월"}).click();
  await seek(".mp-chart-track",.97);
  await expect(chart.locator("dd")).toHaveText(["1,248","168","48","82"]);
  await seek("#report-sample",.34);
  await expect(book.locator("table")).toHaveAccessibleName("행사 참가자 명단");
  await seek("#report-sample",.56);
  await expect(book.locator("table")).toHaveAccessibleName("연령 및 성별 참가 현황");
  await seek("#report-sample",.8);
  await expect(book.locator("table")).toHaveAccessibleName("운영 실적 보고서");
  await book.getByRole("button",{name:"참가자 명단"}).click();
  await seek("#report-sample",.6);
  await expect(book.locator("table")).toHaveAccessibleName("행사 참가자 명단");
});

for (const width of [390,1440]) {
  test("첫 화면에서는 하단 배경을 요청하지 않고 스크롤 시 상단바 경계를 유지한다 · "+width,async ({page})=>{
    await page.setViewportSize({width,height:844});
    const images = new Set<string>();
    page.on("request",req=>images.add(new URL(req.url()).pathname));
    await page.goto("/");
    await expect(page.locator("#start [data-pin]")).toHaveAttribute("data-state","start");
    expect(images.has("/product/foyer.webp")).toBeFalsy();
    expect([...images].some(path=>/\/product\/(tide|hardware|enroll)/.test(path))).toBeFalsy();
    if (width===1440) expect(images.has("/product/reception-tall.webp")).toBeFalsy();
    for (const motion of ["no-preference","reduce"] as const) {
      await page.emulateMedia({reducedMotion:motion});
      const row = page.locator("#faq");
      await row.evaluate(el=>{
        scrollBy({top:el.getBoundingClientRect().top+25,behavior:"instant"});
      });
      await expect.poll(()=>row.evaluate(el=>{
        const rect = el.getBoundingClientRect();
        const top = document.querySelector(".mp-header")!.getBoundingClientRect().bottom;
        const value = getComputedStyle(el).clipPath.match(/^inset\(([\d.]+)(%|px)/);
        if (!value) return Infinity;
        return Math.abs(rect.top+Number(value[1])*(value[2]==="%" ? rect.height/100 : 1)-top);
      })).toBeLessThan(2);
    }
    await page.locator("#kiosk").evaluate(el=>el.scrollIntoView({behavior:"instant"}));
    await expect.poll(()=>images.has("/product/foyer.webp")).toBeTruthy();
  });
}

test("모바일에서는 고정 시연의 스크롤 거리만 두 배로 늘린다", async ({page})=>{
  await page.goto("/");
  await expect(page.locator("#start [data-pin]")).toHaveAttribute("data-state","start");
  for (const [width,height,factor] of [[390,844,2],[844,390,2],[1440,880,1]] as const) {
    await page.setViewportSize({width,height});
    const sections = [
      ["#start",110],[".mp-chart-track",155],[".mp-book-track",172],
      ["#tablets [data-track]",270],["#kiosk",390],
      ...(factor===2 ? [["#console",205] as const] : []),
    ] as const;
    for (const [selector,units] of sections) {
      const travel=await page.locator(selector).evaluate(el=>parseFloat(getComputedStyle(el,"::after").height));
      expect(travel,selector).toBeCloseTo(height*units*factor/100,0);
    }
    const film=page.locator("#desk");
    const distance=await film.evaluate(el=>el.getBoundingClientRect().height-el.firstElementChild!.getBoundingClientRect().height);
    const multiplier = await page.evaluate(() => /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2 ? 2 : 1);
    expect(distance).toBeCloseTo(height*4.6*factor*multiplier,0);
  }
});

test("홈페이지가 활성화된 뒤에도 본문 글꼴은 한 번만 요청한다", async ({page}) => {
  const fonts: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path === "/fonts/MovePassHome.woff2") fonts.push(path);
  });
  await page.goto("/");
  await expect(page.locator("#start [data-pin]")).toHaveAttribute("data-state", "start");
  await page.evaluate(() => document.fonts.ready);
  expect(fonts).toEqual(["/fonts/MovePassHome.woff2"]);
  await expect(page.locator('link[rel="preload"][as="font"][href*="MovePassHome"]')).toHaveCount(0);
});

for (const [device, platform, touches, multiplier] of [
  ["Mac","Macintosh; Intel Mac OS X 10_15_7",0,2],
  ["Windows","Windows NT 10.0; Win64; x64",0,1],
  ["iPad 데스크톱 모드","Macintosh; Intel Mac OS X 10_15",5,1],
] as const) {
  test.describe(device+" 스크롤",()=>{
    test.use({userAgent:"Mozilla/5.0 ("+platform+") AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15"});
    test("맥에서만 기기 연동 영상의 스크롤 거리를 두 배로 늘린다",async ({page})=>{
      await page.addInitScript(value=>Object.defineProperty(navigator,"maxTouchPoints",{value}),touches);
      await page.setViewportSize({width:1440,height:880});
      await page.goto("/");
      await expect(page.locator("#start [data-pin]")).toHaveAttribute("data-state","start");
      const film=page.locator("#desk");
      const travel=await film.evaluate(el=>el.getBoundingClientRect().height-el.firstElementChild!.clientHeight);
      expect(travel).toBe(4048*multiplier);
      expect(await page.locator("#tablets [data-track]").evaluate(el=>getComputedStyle(el,"::after").height)).toBe("2376px");
    });
  });
}

test.describe("Windows 기기 소개 영상", () => {
  test.use({ userAgent:"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36" });
  for (const [label, effectiveType, saveData, filename] of [
    ["일반 연결", "4g", false, "hardware-seek.mp4"],
    ["데이터 절약", "4g", true, "hardware.mp4"],
    ["느린 연결", "3g", false, "hardware.mp4"],
  ] as const) {
    test(label+"에서 해당 영상만 한 번 요청한다", async ({page})=>{
      await page.setViewportSize({width:1440,height:870});
      await page.addInitScript(value=>Object.defineProperty(navigator,"connection",{value}), {effectiveType, saveData});
      const films:string[] = [];
      page.on("request",req=>{
        const path = new URL(req.url()).pathname;
        if (/\/hardware.*\.mp4$/.test(path)) films.push(path);
      });
      await page.goto("/");
      await expect(page.locator("#start [data-pin]")).toHaveAttribute("data-state","start");
      const stage = page.locator("#tablets [data-take]");
      const movie = stage.locator("video");
      test.skip(!await movie.evaluate(el=>(el as HTMLVideoElement).canPlayType("video/mp4")), "H.264 미지원");
      expect(films).toEqual([]);
      await stage.evaluate(el=>el.scrollIntoView({behavior:"instant"}));
      await expect(stage).toHaveAttribute("data-loaded","");
      await expect(movie).toHaveJSProperty("videoWidth",1800);
      await expect(movie).toHaveJSProperty("videoHeight",1128);
      await stage.locator('[data-jump="phone"]').click();
      await expect(stage).toHaveAttribute("data-device","phone");
      expect(films).toEqual(["/product/"+filename]);
    });
  }
});

test("푸터 물결은 화면 안에서만 움직이고 동작 줄이기와 키보드 탐색을 지원한다",async ({page,browserName})=>{
  await page.goto("/#footer");
  const footer = page.getByRole("contentinfo");
  const tide = footer.locator("canvas");
  const sample = () => tide.evaluate(el=>{
    if (!(el instanceof HTMLCanvasElement)) throw Error("Canvas missing");
    const ctx = el.getContext("2d")!;
    const strip = ctx.getImageData(0, Math.floor(el.height / 2), el.width, 12);
    return strip.data.reduce((sum, value, index) => sum + (index % 4 === 3 ? value : 0), 0);
  });
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:780});
    await footer.evaluate(el=>el.scrollIntoView({behavior:"instant"}));
    await expect(page.getByRole("banner")).not.toHaveAttribute("data-dark","");
    await expect.poll(sample).toBeGreaterThan(0);
    const before = await sample();
    await expect.poll(sample).not.toBe(before);
    await expect(footer.getByRole("navigation")).toHaveCount(4);
    const brand=footer.locator(".mp-footer-brand");
    await brand.focus();
    // On macOS WebKit, Option+Tab includes links in the keyboard rotation.
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
    await expect(footer.getByRole("link",{name:"서비스 소개",exact:true})).toBeFocused();
    await expect(footer.locator(".mp-efface")).toHaveAttribute("href","https://efface.dev");
    await expect(footer.locator("address dt")).toHaveText(["상호:", "대표:", "주소:", "사업자등록번호:", "문의:"]);
    const lookup=footer.getByRole("link",{name:"사업자정보확인",exact:true});
    await expect(lookup).toHaveAttribute("href","https://moneypin.biz/bizno/detail/2450803396/");
    await expect(lookup).toHaveAttribute("target","_blank");
    await expect(lookup).toHaveAttribute("rel",/noopener/);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
  const expectRest = async () => {
    const waitFrames = () => page.evaluate(()=>new Promise<void>(resolve=>{
      requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    }));
    await waitFrames();
    const frozen = await sample();
    await waitFrames();
    expect(await sample()).toBe(frozen);
  };
  await page.evaluate(()=>scrollTo({top:0,behavior:"instant"}));
  await expect(tide).not.toBeInViewport();
  await expectRest();
  await page.emulateMedia({reducedMotion:"reduce"});
  await footer.evaluate(el=>el.scrollIntoView({behavior:"instant"}));
  await expect(tide).toBeInViewport();
  await expectRest();
});

test("브라우저가 워커를 차단해도 푸터가 같은 해상도로 움직인다", async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "Worker", { value: class {
      constructor() { throw new DOMException("Worker disabled", "SecurityError"); }
    } });
  });
  await page.setViewportSize({width:1280,height:820});
  await page.goto("/#footer");
  const tide = page.locator(".mp-foot-tide");
  await tide.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  const sample = () => tide.evaluate((node:HTMLCanvasElement)=>{
    if (node.width < node.clientWidth * 2) return 0;
    const pixels = node.getContext("2d")!.getImageData(0, node.height / 2, node.width, 6);
    return pixels.data.reduce((sum,value,i)=>sum + (i % 4 === 3 ? value : 0),0);
  });
  await expect.poll(sample).toBeGreaterThan(0);
  const first = await sample();
  await expect.poll(sample).not.toBe(first);
});

test("푸터가 마우스 조작 없이 가로형 MVPASS와 슬로건을 차례로 만들고 다시 반복한다", async ({page}) => {
  await page.setViewportSize({width:1280,height:840});
  await page.goto("/#footer");
  const tide = page.getByRole("contentinfo").locator(".mp-foot-tide");
  await tide.evaluate(node=>node.scrollIntoView({block:"center",behavior:"instant"}));
  await expect(tide).toHaveCSS("pointer-events","none");

  // Compare the painted bounds, not an internal timer. The horizontal
  // wordmark includes colored pixels on the left and PASS on the right.
  const scene = () => tide.evaluate((canvas:HTMLCanvasElement) => {
    const {width,height} = canvas;
    const data = canvas.getContext("2d")!.getImageData(0,0,width,height).data;
    let left=width, right=0, top=height, bottom=0, v=0, pass=0;
    for (let y=0; y<height; y+=3) {
      for (let x=0; x<width; x+=3) {
        const i=(y*width+x)*4;
        if (data[i+3]! < 50) continue;
        left=Math.min(left,x);
        right=Math.max(right,x);
        top=Math.min(top,y);
        bottom=Math.max(bottom,y);
        if (x < width/2 && data[i+2]! - data[i]! > 65) v++;
        if (x > width/2 && data[i]! > 225) pass++;
      }
    }
    const span=(right-left)/width;
    if (span > .95) return "wave";
    if (Math.abs((left+right)/width-1) > .025 || pass < 80) return "moving";
    if (span > .32 && span < .35 && v > 80) return "wordmark";
    if (span > .365 && span < .395 && (bottom-top)/height < .24 && !v) {
      // A settled letter must contain a continuous stroke, not isolated dots.
      for (let y=top; y<=bottom; y+=3) {
        let run=0;
        for (let x=left; x<=right; x++) {
          run = data[(y*width+x)*4+3]! > 210 ? run+1 : 0;
          if (run > width*.02) return "slogan";
        }
      }
    }
    return "moving";
  });
  const wait = (name:string) => expect.poll(scene,{timeout:7000,intervals:[100,200]}).toBe(name);
  await wait("wordmark");
  await page.mouse.move(18,200);
  await wait("slogan");
  await page.mouse.move(1220,200);
  await wait("wave");
  await wait("wordmark");
  await page.emulateMedia({reducedMotion:"reduce"});
  await wait("wordmark");
});

test("언어 메뉴는 네이티브 목록 없이 키보드와 작은 화면을 지원하고 주소를 유지한다", async ({ page }) => {
  await page.setViewportSize({width:320,height:610});
  await page.goto("/?from=nav#footer");
  const trigger = page.locator(".mp-language");
  await expect(page.locator("footer select")).toHaveCount(0);
  await expect(trigger).toBeEnabled();
  await trigger.press("ArrowUp");
  const list = page.getByRole("listbox",{name:"언어 변경"});
  await expect(list).toBeInViewport({ratio:.99});
  await expect(list.getByRole("option")).toHaveText(["한국어","English","简体中文","日本語"]);
  await expect(list.getByRole("option",{selected:true})).toBeFocused();
  await page.keyboard.press("End");
  await expect(list.getByRole("option",{name:"日本語"})).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(list).not.toBeAttached();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(list).toBeVisible();
  // The list can cover the address when it opens upward. Tap the page gutter.
  await page.mouse.click(5,480);
  await expect(list).not.toBeAttached();
  await trigger.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/en?from=nav#footer");
  await expect(page.locator(".mp-language")).toHaveText("English");
});
