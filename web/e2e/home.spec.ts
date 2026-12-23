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
    .toEqual(["start","overview","tablets","applications","console","attendance","kiosk","faq"]);
  await page.locator("#check-in").evaluate(node => node.scrollIntoView({behavior:"instant"}));
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","result");
  await expect(page.locator("#start .mp-verified")).toHaveCSS("opacity","1");
  await expect(page.locator("#start .mp-verified")).toHaveAttribute("alt", "인증 완료. 환영합니다, 홍길동님 (정기 회원). 12월 23일 13:10:41");
  await expect(page.locator("#start .mp-verified")).toHaveJSProperty("naturalWidth",1380);
  await expect(page.locator("#start .mp-camera,#start .mp-web-demo,#start .mp-code-reader")).toHaveCount(0);
  await page.getByRole("button",{name:"주요 기능"}).click();
  await page.getByRole("navigation").getByRole("link",{name:"관리자 기능"}).click();
  await expect(header).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.locator(".mp-tour-stage")).toHaveCSS("opacity", "1");
  const tab = page.getByRole("tab",{name:"출석·이용 기록"});
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected","true");
  await tab.press("ArrowRight");
  await expect(page.getByRole("tab",{name:"예약 관리"})).toBeFocused();
  await page.getByRole("button",{name:"예약 관리 화면 크게 보기"}).click();
  const modal = page.getByRole("dialog",{name:"예약 관리 화면 크게 보기"});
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
  await page.getByRole("navigation").getByRole("link",{name:"자주 묻는 질문"}).click();
  await expect(menu).toHaveAttribute("aria-expanded","false");
  for (const [width,height] of [[320,668],[390,844],[620,720],[768,1024],[1024,768],[1440,900]] as const) {
    await page.setViewportSize({width,height});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
});

for (const [os, platform, speed] of [
  ["Windows", "Windows NT 10.0; Win64; x64", 3],
  ["macOS", "Macintosh; Intel Mac OS X 10_15_7", 1],
] as const) {
  test.describe(os, () => {
    test.use({ userAgent: `Mozilla/5.0 (${platform}) AppleWebKit/537.36 Chrome/145.0 Safari/537.36` });

    test("기본 스크롤을 유지하고 기기에 맞는 거리로 장면과 바로가기를 연결한다", async ({page}) => {
      await page.goto("/home");
      await expect(page.locator(".mp-stage")).toHaveAttribute("data-state", "start");
      const lengths = await page.locator("main > section:has(> [data-pin])").evaluateAll(sections =>
        sections.map(section => {
          const style = getComputedStyle(section);
          const stage = section.querySelector<HTMLElement>("[data-pin]")!;
          const lead = parseFloat(getComputedStyle(stage).top) - parseFloat(style.scrollMarginTop);
          const distance = section.getBoundingClientRect().height - stage.offsetHeight + parseFloat(style.marginBottom) - lead;
          return Math.round(distance / innerHeight * 100);
        })
      );
      expect(lengths).toEqual([366,132,234,720,540,1476,490].map(n => Math.round(n / speed)));
      const end = await page.locator("#check-in").evaluate(el => el.getBoundingClientRect().top / innerHeight);
      expect(end).toBeCloseTo(3.66 / speed, 2);
      await page.locator("#overview").evaluate(el => el.scrollIntoView({behavior:"instant"}));
      await expect(page.locator(".mp-intro-stage")).toHaveCSS("opacity", "1");
      await page.evaluate(() => { location.hash = "qr-check-in"; });
      await expect(page.locator(".mp-attendance-stage")).toHaveAttribute("data-state","scan");
      await expect(page.locator(".mp-web-scan")).toBeInViewport();
      await page.setViewportSize({width:720, height:860});
      const narrow = await page.locator("#check-in").evaluate(el => (el.getBoundingClientRect().top + scrollY) / innerHeight);
      expect(narrow).toBeCloseTo(4.2 / speed, 2);
    });
  });
}

test("스크롤 방향에 맞춰 기기와 관리 화면을 바꾸고 iOS에서 출석 결과를 표시한다", async ({page}) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  await page.goto("/home");
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state", "start");
  await expect(page.locator("h1")).toHaveText("두 손 가볍게. Just show up.");

  async function scrollToPosition(id: string, percent: number) {
    await page.locator("#" + id).evaluate((section, p) => {
      const stage = section.querySelector<HTMLElement>("[data-pin]");
      if (!stage) throw Error("공개 화면의 스크롤 영역이 없습니다");
      const style = getComputedStyle(section);
      const offset = parseFloat(getComputedStyle(stage).top);
      const lead = Math.max(0, offset - parseFloat(style.scrollMarginTop));
      const start = section.getBoundingClientRect().top + window.scrollY - offset + lead;
      const travel = section.getBoundingClientRect().height - stage.offsetHeight + parseFloat(style.marginBottom) - lead;
      window.scrollTo({top: start + travel * p, behavior: "instant"});
    }, percent);
  }

  await expect(page.locator(".mp-terminal-menu")).toHaveAttribute("alt",/얼굴 인증, QR 출석, 회원 로그인.*동아리/);
  await expect(page.locator(".mp-terminal-menu")).toHaveJSProperty("naturalWidth",1380);
  await expect(page.locator(".mp-opening")).toHaveText("두 손 가볍게. Just show up.");
  await scrollToPosition("start",.35);
  await expect(page.locator(".mp-face-touch")).toHaveCSS("opacity","1");
  await expect(page.locator(".mp-verified")).toHaveCSS("opacity","0");
  for (const [p, state, selector] of [
    [.24,"face",".mp-recognize"],[.35,"matched",".mp-matched"],[.51,"login",".mp-web-demo"],[.64,"member",".mp-member-home"],
    [.83,"scan",".mp-web-scan"],[.97,"result",".mp-done"],[.80,"scan",".mp-web-scan"],[0,"face",".mp-recognize"],
  ] as const) {
    await scrollToPosition("attendance",p);
    await expect(page.locator(".mp-attendance-stage")).toHaveAttribute("data-state",state);
    await expect(page.locator(selector)).toHaveCSS("opacity","1");
  }
  const preview=page.locator("#request-preview");
  for (const [p, kind, finished] of [[0,"room",false],[.23,"room",true],[.44,"visitor",false],
    [.56,"visitor",true],[.72,"item",false],[.95,"item",true],[.45,"visitor",false],[.08,"room",false]] as const) {
    await scrollToPosition("applications",p);
    await expect(preview).toHaveAttribute("data-kind",kind);
    await expect(preview).toHaveAttribute("data-finished",String(finished));
    const current=preview.locator('.mp-request-pages[aria-hidden="false"] img[aria-hidden="false"]');
    await expect.poll(()=>current.evaluate(node=>{
      const src=new URL((node as HTMLImageElement).src);
      return new URL(src.searchParams.get("url") ?? src.href, src).pathname;
    })).toEqual("/product/"+(finished?"receipt":"apply")+"-"+kind+".webp");
    await expect(current).toHaveAttribute("sizes",/vw/);
  }
  await scrollToPosition("tablets", 0.95);
  await expect(page.locator(".mp-galaxy")).toHaveCSS("opacity", "1");
  await expect(page.locator("#tablets")).toContainText("아이폰과 갤럭시 폰");
  await expect(page.locator(".mp-specs")).toContainText("iPadOS 16");
  await expect(page.locator(".mp-specs")).toContainText("Android 10");
  await expect(page.locator(".mp-specs")).toContainText("Windows 10 버전 2004 이상 · x64");
  await scrollToPosition("kiosk", .56);
  const guide = page.locator(".mp-register");
  await expect(guide).toHaveAttribute("data-state","left");
  await expect(guide.locator(".mp-extraction strong")).toHaveText("98.3%");
  await expect(guide.locator(".mp-extraction small")).toHaveText("내부 테스트 결과 · 얼굴 폭 132px 기준 (177/180회)");
  await guide.getByRole("button",{name:"얼굴 특징 추출률 측정 방법"}).click();
  const method = page.getByRole("dialog",{name:"얼굴 특징 추출률 측정 방법"});
  await expect(method).toContainText("실제 사용자의 등록이나 본인 인증 성공률");
  await method.getByRole("button",{name:"닫기"}).click();
  await expect(method).toBeHidden();
  await guide.getByRole("button",{name:"얼굴 특징 추출률 측정 방법"}).click();
  await page.keyboard.press("Escape");
  await expect(method).toBeHidden();
  await expect(guide.locator(".mp-meter").first().locator("b")).toHaveText("100%");
  await scrollToPosition("kiosk", .99);
  await expect(guide.locator(".mp-meter.complete")).toHaveCount(3);
  await scrollToPosition("kiosk", .78);
  await expect(guide).toHaveAttribute("data-state","right");
  await expect(guide.locator(".mp-meter.complete")).toHaveCount(2);
  const hero = page.locator("#console");
  await expect(page.locator(".mp-site")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(hero).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const shadow = await page.locator(".mp-window").evaluate(node => getComputedStyle(node).boxShadow);
  expect(shadow.match(/rgba?\(0, 0, 0[,)]/g)).toHaveLength(2);
  for (const [p, label] of [[.375,"운영 현황"],[.39,"출석·이용 기록"],[.7,"예약 관리"],[.675,"출석·이용 기록"],[.36,"운영 현황"]] as const) {
    await scrollToPosition("console", p);
    await expect(page.getByRole("tab",{selected:true})).toHaveText(label);
    await expect(hero.locator("#tour-title")).toHaveCSS("opacity","1");
    await expect(hero.locator("#tour-title")).toBeInViewport({ratio:1});
    await expect(page.getByRole("tabpanel")).toHaveAccessibleName(label);
    // Stop just before and after a boundary, including on reverse scroll.
    await expect.poll(() => hero.evaluate(root => {
      const slide = root.querySelector('.mp-slide[aria-hidden="false"]');
      const view = root.querySelector(".mp-view");
      if (!slide || !view) return Infinity;
      return Math.abs(slide.getBoundingClientRect().left - view.getBoundingClientRect().left);
    })).toBeLessThan(.8);
  }
  await expect(page.locator(".mp-phone-stage,#kiosk .mp-phone,.mp-privacy-notes")).toHaveCount(0);
  await scrollToPosition("kiosk",0);
  await expect(guide).toHaveAttribute("data-state","photo");
  await page.getByRole("link",{name:"얼굴 정보는 어디에 보관하나요?"}).click();
  await expect(page.locator("#privacy")).toBeInViewport();
  await expect(page.locator("footer img")).toHaveAttribute("src", "/mvpass.svg?v=644a32daea");
  await expect(page.locator("footer")).not.toContainText("운영하는 서비스입니다");
  await expect(page.locator("footer address")).toContainText("이페이스 (efface)");
  expect(await page.locator("footer").evaluate(footer=>{
    const logo=footer.querySelector("img")!.getBoundingClientRect();
    const slogan=footer.querySelector(".mp-slogan")!.getBoundingClientRect();
    return slogan.top>logo.bottom && Math.abs(slogan.left-logo.left)<1;
  })).toBe(true);
  await expect(page.locator("footer address a")).toHaveAttribute("href","mailto:contact@efface.dev");
  await expect(page.locator("#privacy")).toContainText("얼굴 특징값은 서버에서 사용자 정보와 분리해 암호화");
  expect(errors).toEqual([]);
});

test("관리자 소개 제목과 탭, 미리보기가 낮은 화면에서도 한 화면에 남는다",async ({page})=>{
  for (const [width,height] of [[1495,980],[1366,768],[390,844],[320,568],[844,390],[768,1024]] as const) {
    await page.setViewportSize({width,height});
    await page.goto("/home#console");
    await expect(page.locator("html")).toHaveCSS("scroll-behavior","auto");
    const title=page.locator("#tour-title");
    await expect(page.locator(".mp-tour-stage")).toHaveCSS("opacity","1");
    for (const label of ["운영 현황","출석·이용 기록","예약 관리"]) {
      await page.getByRole("tab",{name:label}).click();
      await expect(page.getByRole("tab",{selected:true})).toHaveText(label);
      await expect(title).toHaveCSS("opacity","1");
      await expect.poll(()=>title.evaluate(heading=>{
        const box=(selector:string)=>document.querySelector(selector)!.getBoundingClientRect();
        const rect=heading.getBoundingClientRect();
        const preview=box(".mp-window");
        const active=document.querySelector<HTMLImageElement>('.mp-slide[aria-hidden="false"] img');
        if (!active?.naturalWidth) return false;
        const image=active.getBoundingClientRect();
        return rect.top>=box(".mp-header").bottom-1 && rect.bottom<=box(".mp-tabs").top+1
          && preview.top>=box(".mp-caption").bottom-1 && preview.height>=Math.min(innerHeight*.32,innerWidth*.54)
          && Math.abs(image.width*active.naturalHeight/active.naturalWidth-image.height)<=1.5
          && getComputedStyle(document.querySelector(".mp-view")!).clipPath==="none"
          && image.left>=0 && image.right<=innerWidth+1
          && Math.abs(image.left-preview.left)<1.5 && Math.abs(image.right-preview.right)<1.5
          && Math.abs(image.top-preview.top)<1.5 && Math.abs(image.bottom-preview.bottom)<1.5
          && box(".mp-tour small").bottom<=innerHeight+1 && document.documentElement.scrollWidth<=innerWidth;
      }),{message:width+"×"+height+" "+label}).toBe(true);
    }
  }
});

test("작은 화면에서 얼굴 특징 추출률과 측정 조건을 함께 표시한다", async ({page}) => {
  for (const [width,height] of [[320,568],[390,844],[844,390]] as const) {
    await page.setViewportSize({width,height});
    await page.goto("/home#kiosk");
    await expect(page.locator("html")).toHaveCSS("scroll-behavior","auto");
    const stat = page.locator(".mp-extraction");
    await expect(stat).toBeInViewport({ratio:.99});
    await expect(stat.locator("small")).toBeInViewport({ratio:.99});
    await expect(stat.locator("strong")).toHaveCSS("color","rgb(21, 78, 214)");
    expect(await stat.evaluate(node=>parseFloat(getComputedStyle(node.querySelector("strong")!).fontSize) >
      parseFloat(getComputedStyle(node).fontSize))).toBe(true);
    await stat.getByRole("button",{name:"얼굴 특징 추출률 측정 방법"}).click();
    const method = page.getByRole("dialog",{name:"얼굴 특징 추출률 측정 방법"});
    const close = method.getByRole("button",{name:"닫기"});
    await expect(close).toBeInViewport({ratio:.99});
    await close.click();
    await expect(method).toBeHidden();
    await expect(stat).toBeInViewport({ratio:.99});
  }
});

test("작은 화면에서 동작 줄이기를 켜도 수동 탭과 확대를 지원한다", async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/home#console");
  await expect(page.locator(".mp-tour-stage")).toHaveCSS("position", "static");
  await page.getByRole("tab", {name: "예약 관리"}).click();
  await page.getByRole("button", {name: "예약 관리 화면 크게 보기"}).click();
  const region = page.getByRole("region", {name: "관리자 화면 확대"});
  await expect(region).toBeVisible();
  expect(await region.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  await page.getByRole("button",{name:"닫기"}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".mp-register .mp-portrait")).toBeVisible();
  await page.emulateMedia({reducedMotion:"no-preference"});
  await expect(page.locator(".mp-tour-stage")).toHaveCSS("position", "sticky");
  await page.locator("#kiosk").evaluate(el=>el.scrollIntoView({behavior:"instant"}));
  await expect(page.locator(".mp-register")).toHaveAttribute("data-state", "photo");
});

test("큰 화면에서 역스크롤과 중간 새로고침으로 두 소개 화면이 겹치지 않는다", async ({page}) => {
  await page.setViewportSize({ width: 2402, height: 1233 });
  await page.goto("/home");
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state", "start");
  const frames = await page.evaluate(async () => {
    const hero = document.querySelector<HTMLElement>(".mp-scene")!;
    const copy = document.querySelector<HTMLElement>(".mp-copy")!;
    const incoming = document.querySelector<HTMLElement>(".mp-intro-stage")!;
    const end = document.querySelector<HTMLElement>("#check-in")!.offsetTop;
    const span = -parseFloat(getComputedStyle(hero).marginBottom);
    const samples = [];
    for (const p of [0, .19, .36, .41, .45, .49, .55, .82, 1, .56, .42, .1, .9]) {
      window.scrollTo({top: end + span * p, behavior:"instant"});
      await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      const a = Number(getComputedStyle(copy).opacity);
      const b = Number(getComputedStyle(incoming).opacity);
      samples.push([a,b]);
    }
    return samples;
  });
  for (const frame of frames) expect(Math.min(...frame)).toBeLessThan(.001);
  await expect(page.locator(".mp-intro-stage")).toHaveCSS("opacity","1");
  await page.reload();
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state",/^(start|result)$/);
  // WebKit can restore the top when reloading before updating scroll history.
  // Check the actual restored position, then reload at a named location.
  if (await page.evaluate(() => window.scrollY === 0)) {
    await expect(page.locator(".mp-copy")).toHaveCSS("opacity","1");
    await expect(page.locator(".mp-intro-stage")).toHaveCSS("opacity","0");
  } else {
    await expect(page.locator(".mp-intro-stage")).toHaveCSS("opacity","1");
    await expect(page.locator(".mp-copy")).toHaveCSS("opacity","0");
  }
  await page.getByRole("button",{name:"주요 기능"}).click();
  await page.getByRole("navigation").getByRole("link", {name:"키오스크", exact:true}).click();
  await expect(page).toHaveURL(/#tablets$/);
  await expect(page.locator(".mp-tablet-stage")).toHaveCSS("opacity","1");
  await page.reload();
  await expect(page).toHaveURL(/#tablets$/);
  await expect(page.locator(".mp-tablet-stage")).toBeInViewport();
  await expect(page.locator(".mp-tablet-stage")).toHaveCSS("opacity","1");
  await expect(page.locator(".mp-copy")).toHaveCSS("opacity","0");
  await expect(page.locator(".mp-header")).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
});

test("추가 영상을 받지 않고 키오스크에서 확인한 출석을 관리자 첫 줄에 표시한다", async ({page}) => {
  const media: string[] = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.endsWith(".mp4") || path.includes("/film-")) media.push(path);
  });
  await page.goto("/home");
  await expect(page.locator("#film,video")).toHaveCount(0);
  await page.locator("#attendance").evaluate(node => node.scrollIntoView({behavior:"instant"}));
  await page.locator("#attendance").getByRole("button",{name:"출석 결과 보기"}).click();
  await expect(page.locator(".mp-attendance-stage")).toHaveAttribute("data-state","matched");
  await expect(page.locator(".mp-auth-preview .mp-request-kiosk")).toHaveAccessibleName("이서윤님, 정기 회원, 오후 1:10:41 출석 완료");
  await page.locator("#console").evaluate(node => node.scrollIntoView({behavior:"instant"}));
  await page.getByRole("tab",{name:"출석·이용 기록"}).click();
  await expect(page.getByRole("tabpanel")).toContainText("이서윤님(정기 회원)의 오후 1:10:41");
  await expect(page.locator(".mp-latest-visit")).toHaveCSS("opacity","1");
  await page.emulateMedia({reducedMotion:"reduce"});
  await expect(page.locator(".mp-latest-visit")).toHaveCSS("opacity","1");
  expect(media).toHaveLength(0);
});

test("대관·행사·대여는 키오스크 신청서와 처리 내역, 관리자 화면을 확대할 수 있다",async ({page})=>{
  const calls:string[]=[];
  page.on("request",r=>{if (new URL(r.url()).pathname.startsWith("/v1/")) calls.push(r.method());});
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/home#applications");
  const section=page.locator("#applications");
  await expect(section.locator(".mp-application-stage")).toHaveCSS("position","static");
  await expect(section.locator(".mp-request-kiosk")).toBeInViewport();
  for(const [label,done] of [["장소 대관","사용 완료"],["행사 신청","신청 완료"],["물품 대여","반납 완료"]] as const) {
    await section.getByRole("button",{name:label,exact:true}).click();
    const enlarge=section.getByRole("button",{name:label==="행사 신청"?"행사 신청서 크게 보기":label+" 신청서 크게 보기"});
    await enlarge.press("Enter");
    const modal=page.getByRole("dialog");
    await expect(modal.getByRole("img")).toHaveJSProperty("naturalWidth",1488);
    await page.keyboard.press("Escape");
    await expect(enlarge).toBeFocused();
    await section.getByRole("button",{name:done+" 화면 보기"}).click();
    await expect(section.getByRole("button",{name:label==="행사 신청"?"행사 신청 완료 크게 보기":label+" 처리 결과 크게 보기"})).toBeVisible();
    await section.getByRole("button",{name:"관리자 화면 보기"}).click();
    await expect(modal).toHaveAccessibleName(label+" 관리자 화면");
    await expect(modal.getByRole("img")).toHaveJSProperty("naturalWidth",1995);
    await modal.getByRole("button",{name:"닫기"}).click();
  }
  expect(calls).toHaveLength(0);
});

for (const motion of ["reduce","no-preference"] as const) {
  test("첫 로딩 중 누른 QR 출석이 로그인 시연으로 이어진다 · "+motion,async ({page})=>{
    await page.setViewportSize({width:390,height:844});
    await page.emulateMedia({reducedMotion:motion});
    let resume:()=>void=()=>{};
    const ready=new Promise<void>(resolve=>{resume=resolve;});
    await page.route("**/_next/static/**/*.js*",async route=>{
      await ready;
      await route.continue();
    });
    const stage=page.locator(".mp-attendance-stage");
    try {
      await page.goto("/home#attendance",{waitUntil:"commit"});
      const qr=stage.getByRole("link",{name:"QR 출석",exact:true});
      await expect(qr).toBeInViewport();
      await qr.click();
      await expect(page).toHaveURL(/#member-login$/);
    } finally {
      resume();
    }
    await expect(stage).toHaveAttribute("data-state","login",{timeout:12000});
    await expect(stage.locator(".mp-web-login")).toBeVisible();
    await stage.getByRole("button",{name:"얼굴인식",exact:true}).press("Space");
    await expect(stage).toHaveAttribute("data-state","face");
  });
}

test("회원이 iPhone 웹에서 만든 QR을 키오스크가 읽는 과정을 직접 눌러 볼 수 있다",async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto("/home#member-login");
  const stage=page.locator(".mp-attendance-stage");
  await expect(stage).toHaveAttribute("data-state","login");
  await expect(stage.locator(".mp-island")).toBeVisible();
  // Read the rendered example behind each transparent tap target. Stale screen
  // captures or offsets must not send the user to an empty part of the phone.
  async function tapExample(name:string){
    const target=stage.getByRole("button",{name,exact:true});
    const blue=await target.evaluate(async node=>{
      const pic=node.parentElement?.querySelector("img");
      if(!pic)throw new Error("시연 화면이 없습니다.");
      await pic.decode();
      const canvas=document.createElement("canvas");
      canvas.width=pic.naturalWidth;
      canvas.height=pic.naturalHeight;
      const ctx=canvas.getContext("2d");
      if(!ctx)throw new Error("시연 화면을 확인할 수 없습니다.");
      ctx.drawImage(pic,0,0);
      const css=getComputedStyle(node);
      const scale=pic.naturalWidth/pic.clientWidth;
      const x=parseFloat(css.left)*scale;
      const y=parseFloat(css.top)*pic.naturalHeight/pic.clientHeight;
      const width=parseFloat(css.width)*scale;
      const {data}=ctx.getImageData(x,y-4,width,8);
      let count=0;
      for(let i=0;i<data.length;i+=4){
        const red=data[i]??255,green=data[i+1]??255,blue=data[i+2]??0;
        if(blue>140 && blue>Math.max(red,green)+65)count++;
      }
      return count>data.length/8;
    });
    expect(blue).toBe(true);
    await target.click();
  }
  await tapExample("회원 로그인 시연");
  await expect(stage).toHaveAttribute("data-state","member");
  await expect(stage.locator(".mp-member-home img")).toHaveAttribute("alt",/장소 대관, 행사 신청, 물품 대여와 동아리/);
  await tapExample("QR 생성");
  await expect(stage).toHaveAttribute("data-state","scan");
  await expect(stage.locator(".mp-web-scan img")).toHaveJSProperty("naturalWidth",780);
  await expect(stage.locator(".mp-code-reader img")).toHaveAttribute("src","/product/checkin-example.svg");
  await expect(stage.locator(".mp-web-scan")).toBeVisible();
  await expect(stage.locator(".mp-code-reader div")).toBeVisible();
  await expect(stage).toHaveAttribute("data-state","result");
  await expect(stage.locator(".mp-kiosk-complete")).toHaveCSS("opacity","1");
  await expect(stage.locator(".mp-done")).toBeVisible();
  await expect(stage.locator(".mp-code-reader i")).toBeHidden();
  await expect(stage.locator(".mp-kiosk-complete")).toHaveAttribute("alt",/13:12:00 출석 완료/);
});


test("QR 발급과 판독 사이에서 멈추거나 되돌려도 기기마다 한 화면만 보인다", async ({page}) => {
  await page.goto("/home#face-check-in");
  const stage = page.locator(".mp-attendance-stage");
  await expect(stage).toHaveAttribute("data-state", "face");
  await stage.getByRole("button", {name:"QR 출석",exact:true}).click();
  await expect(stage.locator(".mp-web-login")).toBeVisible();
  await expect(stage.locator(".mp-matched")).toBeHidden();
  for (const [time, screen, reading] of [
    [.571, ".mp-member-home", false], [.76, ".mp-web-scan", false],
    [.84, ".mp-web-scan", true], [.914, ".mp-done", false],
    [.83, ".mp-web-scan", true], [.79, ".mp-web-scan", false],
    [.566, ".mp-web-login", false],
  ] as const) {
    await page.evaluate(p => {
      const face = document.querySelector("#face-check-in")!.getBoundingClientRect().top;
      const home = document.querySelector("#member-home")!.getBoundingClientRect().top;
      window.scrollBy({top:face + (home-face)*(p-.167)/(.64-.167),behavior:"instant"});
    }, time);
    await expect(stage.locator(screen)).toBeVisible();
    await expect(stage.locator(".mp-member-screen > div:visible")).toHaveCount(1);
    await expect(stage.locator(".mp-code-reader i:visible")).toHaveCount(reading ? 1 : 0);
    await expect(stage.locator(".mp-kiosk-complete:visible")).toHaveCount(screen === ".mp-done" ? 1 : 0);
  }
  await stage.getByRole("button", {name:"얼굴인식",exact:true}).click();
  await expect(stage.locator(".mp-recognize")).toBeVisible();
  await expect(stage.locator(".mp-web-demo")).toBeHidden();
});

test("출석 단계 바로가기는 앞의 고정 화면을 지나지 않고 바로 조작할 수 있다",async ({page})=>{
  for(const width of [1360,390]){
    await page.setViewportSize({width,height:850});
    await page.goto("/home#face-check-in");
    const stage=page.locator(".mp-attendance-stage");
    await expect(page.locator("html")).toHaveCSS("scroll-behavior","auto");
    for(const [id,frame] of [["face-check-in","face"],["member-login","login"],["member-home","member"],["qr-check-in","scan"]] as const){
      await page.evaluate(key=>{window.location.hash=key;},id);
      await expect(stage).toHaveAttribute("data-state",frame);
      const button=stage.getByRole("button",{name:"QR 출석",exact:true});
      await expect.poll(()=>button.evaluate(el=>{
        const r=el.getBoundingClientRect();
        const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return el.contains(hit)?"button":[location.hash,innerWidth,scrollY,r.top,hit?.nodeName,hit?.className].join(" ");
      }),{message:width+"px / "+id}).toBe("button");
    }
    await stage.getByRole("button",{name:"얼굴인식",exact:true}).click();
    await expect(stage).toHaveAttribute("data-state","face");
    await page.goto("/home#overview");
    await expect(page.locator("html")).toHaveCSS("scroll-behavior","smooth");
  }
});

test("새로 측정한 뒤에도 출석 바로가기와 동작 줄이기는 즉시 이동한다", async ({page}) => {
  await page.goto("/home");
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","start");
  // An inline scroll preference must not override deep-link positioning.
  await page.evaluate(() => { document.documentElement.style.scrollBehavior = "smooth"; });
  const root = page.locator("html");
  const scene = page.locator(".mp-attendance-stage");
  for (const [hash, state] of [["face-check-in","face"],["member-login","login"],["qr-check-in","scan"]] as const) {
    await page.evaluate(id => { location.hash = id; }, hash);
    await expect(root).toHaveCSS("scroll-behavior","auto");
    await expect(scene).toHaveAttribute("data-state",state);
    await expect(scene).toBeInViewport();
  }
  await page.evaluate(() => { location.hash = "overview"; });
  await expect(root).toHaveCSS("scroll-behavior","smooth");
  await page.emulateMedia({reducedMotion:"reduce"});
  await expect(root).toHaveCSS("scroll-behavior","auto");
});

test("동작을 줄인 환경에서도 출석 단계 링크가 올바른 화면을 연다",async ({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/home#member-login");
  const stage=page.locator(".mp-attendance-stage");
  await expect(stage.locator(".mp-web-login")).toBeVisible();
  await page.goto("/home#qr-check-in");
  await expect(stage.locator(".mp-web-scan")).toBeVisible();
  await expect(stage).toHaveAttribute("data-reading","");
  await page.goto("/home#attendance");
  await expect(stage).toHaveAttribute("data-state","face");
  await page.goto("/home#member-login");
  await expect(stage.locator(".mp-web-login")).toBeVisible();
  await page.goto("/home#face-check-in");
  await expect(stage.locator(".mp-recognize")).toBeVisible();
  await expect(stage.locator(".mp-web-demo")).toBeHidden();
});

test("동작 줄이기에서 출석 방법과 QR을 스크롤 없이 선택한다",async ({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/home#attendance");
  const scene=page.locator("#attendance");
  await expect(scene.locator("[data-pin]")).toHaveCSS("position","static");
  await scene.getByRole("button",{name:"QR 출석",exact:true}).click();
  await scene.getByRole("button",{name:"회원 로그인 시연"}).click();
  await scene.getByRole("button",{name:"QR 생성",exact:true}).click();
  await expect(scene.locator(".mp-web-scan")).toHaveCSS("opacity","1");
  await scene.getByRole("button",{name:"출석 결과 보기"}).click();
  await expect(scene.locator(".mp-done")).toHaveCSS("opacity","1");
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

test("첫 화면 다음에 실적 보고서 예시가 나오고 같은 합계를 PDF와 Excel로 볼 수 있다",async ({page})=>{
  await page.goto("/home");
  await page.getByRole("navigation").getByRole("link",{name:"서비스 소개"}).click();
  await expect(page).toHaveURL(/#overview$/);
  const section=page.locator("#overview");
  await expect(section.locator(".mp-intro-stage")).toHaveCSS("opacity","1");
  await expect(section).toContainText("행사 참가자 정보");
  await expect(section).toContainText("협의 후 추가");
  await expect(section.getByRole("link",{name:"맞춤 기능 문의"})).toHaveAttribute("href",/^mailto:contact@efface.dev/);
  const report=section.locator(".mp-report");
  await expect(report).toHaveAttribute("data-format","Excel");
  await expect(report.locator("a, [download], iframe, object, embed")).toHaveCount(0);
  await expect(report.locator(".mp-tools")).toHaveCSS("display","flex");
  await expect(report.locator(".mp-workbook")).toContainText("청소년센터 ·");
  for(const format of ["Excel","PDF"]) {
    const choose=section.getByRole("button",{name:format,exact:true});
    await choose.click();
    await expect(choose).toHaveAttribute("aria-pressed","true");
    await expect(section.getByRole("group",{name:format+" 실적 보고서 예시"})).toBeVisible();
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
    await expect(report.locator("tbody td:last-child")).toHaveText(["3,408","439","126","214"]);
  }
});

test("가로형 보고서의 리본, 셀과 시트가 화면 크기와 관계없이 겹치지 않는다",async ({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/home#overview");
  await page.evaluate(()=>document.fonts.ready);
  const section=page.locator("#overview");
  for(const [width,height] of [[1440,900],[1366,768],[844,390],[768,1024],[390,844],[320,568]] as const) {
    await page.setViewportSize({width,height});
    for(const format of ["Excel","PDF"]) {
      await section.getByRole("button",{name:format,exact:true}).click();
      const layout=await section.evaluate(root=>{
        const el=(name:string)=>root.querySelector<HTMLElement>(name)!;
        const sheet=el(".mp-paper");
        const rect=(name:string)=>el(name).getBoundingClientRect();
        return {
          stacked:rect(".mp-intro-copy").bottom<=rect(".mp-report-controls").top,
          titleRow:!root.querySelector(".mp-workbook") || rect(".mp-workbook").height<rect(".mp-dossier").height/8,
          visible:rect(".mp-sheet-note").bottom<=rect(".mp-sheet-tabs").top+1
            &&rect(".mp-sheet-tabs").bottom<=rect(".mp-dossier").bottom+1,
          fits:sheet.scrollHeight<=sheet.clientHeight+2 && document.documentElement.scrollWidth<=innerWidth
            &&[...sheet.querySelectorAll("td,th")].every(cell=>cell.scrollWidth<=cell.clientWidth+1),
        };
      });
      expect(layout,[width,height,format].join(" ")).toEqual({stacked:true,titleRow:true,visible:true,fits:true});
    }
  }
});

test("상단의 기능 메뉴는 키보드로 열고 닫을 수 있고 모바일 가격표에서도 바로 이동한다",async ({page})=>{
  await page.goto("/home");
  const nav=page.getByRole("navigation");
  const features=nav.getByRole("button",{name:"주요 기능"});
  await expect(nav.getByRole("link")).toHaveText(["서비스 소개","가격 안내","자주 묻는 질문"]);
  await expect(features).toBeEnabled();
  await features.press("Enter");
  await expect(features).toHaveAttribute("aria-expanded","true");
  await expect(nav.locator("#feature-links a")).toHaveText(["키오스크","대관·행사·대여","관리자 기능","출석 방법"]);
  await features.press("ArrowDown");
  await expect(nav.getByRole("link",{name:"키오스크"})).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(nav.getByRole("link",{name:"출석 방법"})).toBeFocused();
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
  await nav.getByRole("link",{name:"출석 방법"}).click();
  await expect(page).toHaveURL(/\/home#attendance$/);
  await expect(page.locator(".mp-attendance-stage")).toHaveCSS("opacity","1");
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
    await section.evaluate(el => {
      const stage = el.querySelector<HTMLElement>("[data-pin]")!;
      const style = getComputedStyle(el), top = parseFloat(getComputedStyle(stage).top);
      const end = el.getBoundingClientRect().bottom + scrollY - top - stage.offsetHeight + parseFloat(style.marginBottom);
      window.scrollTo({top:end-80,behavior:"instant"});
    });
    const guide = section.getByRole("link",{name:"기기별 설치 조건과 출석 방법"});
    await expect(guide).toBeInViewport({ratio:.99});
    await expect(section.locator(".mp-specs dl")).toBeInViewport({ratio:.99});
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

test.describe("모바일 출석 안내", () => {
  test.use({ viewport: { width:390, height:720 }, hasTouch:true, isMobile:true });

  test("화면이 길어져도 관리자 소개에서 바로 얼굴인식으로 이어진다", async ({page}) => {
    // WebKit touch emulation can expose a coarse pointer with zero touch points.
    await page.addInitScript(()=>Object.defineProperty(navigator,"maxTouchPoints",{value:0}));
    await page.goto("/home");
    expect(await page.evaluate(()=>matchMedia("(pointer: coarse)").matches)).toBe(true);
    await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","start");
    await page.evaluate(() => window.scrollTo({top:innerHeight * 2, behavior:"instant"}));
    await page.setViewportSize({width:390,height:844});
    const scene = page.locator("#attendance");
    const stage = scene.locator("[data-pin]");
    const {end,start} = await scene.evaluate(node => {
      const tour = document.querySelector<HTMLElement>("#console")!;
      const pin = tour.querySelector<HTMLElement>("[data-pin]")!;
      const end = tour.getBoundingClientRect().bottom + scrollY + parseFloat(getComputedStyle(tour).marginBottom)
        - pin.offsetHeight - parseFloat(getComputedStyle(pin).top);
      const start = node.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(node).scrollMarginTop);
      window.scrollTo({top:end-60,behavior:"instant"});
      return {end,start};
    });
    await expect(page.getByRole("tab",{selected:true})).toHaveText("예약 관리");
    await expect(page.locator(".mp-theater")).toHaveCSS("opacity","1");
    expect(start-end).toBeLessThanOrEqual(844);
    await page.evaluate(y => window.scrollTo({top:y,behavior:"instant"}),start);
    await expect(stage).toHaveCSS("opacity","1");
    await expect(stage).toHaveAttribute("data-state","face");
    await expect(stage.locator(".mp-recognize")).toBeInViewport();
    await expect(stage.locator(".mp-web-demo")).toBeHidden();
    await page.setViewportSize({width:390,height:720});
    await expect(stage.locator(".mp-camera")).toBeInViewport();
    await expect(stage).toHaveAttribute("data-state","face");
    await stage.getByRole("button",{name:"출석 결과 보기"}).tap();
    await expect(stage).toHaveAttribute("data-state","matched");
    await stage.getByRole("button",{name:"QR 출석 보기"}).tap();
    await expect(stage).toHaveAttribute("data-state","login");
  });

  test("출석 방법 메뉴는 즉시 얼굴인식으로 이동하고 QR 바로가기는 해당 단계를 연다", async ({page}) => {
    await page.goto("/home");
    const stage = page.locator(".mp-attendance-stage");
    const nav = page.getByRole("navigation");
    await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","start");
    await page.setViewportSize({width:390,height:844});
    for(const id of ["","member-login","qr-check-in"]){
      if(id){
        await page.evaluate(hash => { location.hash=hash; },id);
        await expect(stage).toHaveAttribute("data-state",id==="member-login" ? "login" : "scan");
      }
      await page.getByRole("button",{name:"메뉴 열기"}).tap();
      await nav.getByRole("button",{name:"주요 기능"}).tap();
      await nav.getByRole("link",{name:"출석 방법"}).tap();
      await expect(page).toHaveURL(/#attendance$/);
      await expect(page.locator("html")).toHaveCSS("scroll-behavior","auto");
      await expect(stage).toHaveAttribute("data-state","face");
      await expect(stage.getByRole("button",{name:"얼굴인식",exact:true})).toHaveAttribute("aria-pressed","true");
      await expect(stage.locator(".mp-camera")).toBeInViewport();
    }
  });
});

test("모바일 각 단계가 같은 거리를 쓰고 앞뒤 스크롤과 바로가기가 같은 화면에 도착한다",async ({browser})=>{
  const page = await browser.newPage({hasTouch:true});
  await page.setViewportSize({width:390,height:844});
  await page.goto("/home");
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","start");
  const scenes = [
    ["start",["start","result"]], ["overview",[""]], ["tablets",[""]],
    ["applications",["room-false","room-true","visitor-false","visitor-true","item-false","item-true"]],
    ["console",["운영 현황","출석·이용 기록","예약 관리"]],
    ["attendance",["face","matched","login","member","scan","result"]],
    ["kiosk",["photo","front","left","right","done"]],
  ] as const;
  const travel = await page.locator("main > section:has(> [data-pin])").evaluateAll(nodes => nodes.map(node=>{
    const stage = node.querySelector<HTMLElement>("[data-pin]")!;
    const style=getComputedStyle(node), top=parseFloat(getComputedStyle(stage).top);
    const lead=Math.max(0, top-parseFloat(style.scrollMarginTop));
    return {id:node.id,start:node.getBoundingClientRect().top + scrollY - top + lead,
      distance:node.getBoundingClientRect().height-stage.offsetHeight+parseFloat(style.marginBottom)-lead};
  }));
  for(const [id,steps] of scenes){
    const {start,distance}=travel.find(item=>item.id===id)!;
    const step=distance/steps.length;
    expect(Math.abs(step-844*2.1)).toBeLessThan(1);
    if (steps.length===1) continue;
    const stage=page.locator("#"+id+" > [data-pin]");
    for(const i of [...steps.keys(),0]){
      await page.evaluate(top=>window.scrollTo({top,behavior:"instant"}), start + step * (i+.5));
      if(id==="applications"){
        const [kind,done]=steps[i]!.split("-");
        await expect(page.locator("#request-preview")).toHaveAttribute("data-kind",kind!);
        await expect(page.locator("#request-preview")).toHaveAttribute("data-finished",done!);
      }else if(id==="console"){
        await expect(stage.getByRole("tab",{selected:true})).toHaveText(steps[i]!);
      }else{
        await expect(stage).toHaveAttribute("data-state",steps[i]!);
      }
    }
  }
  for (const [anchor,phase] of [["member-login","login"],["member-home","member"],["qr-check-in","scan"],["face-check-in","face"]] as const) {
    await page.locator("#"+anchor).evaluate(node=>node.scrollIntoView({behavior:"instant"}));
    await expect(page.locator(".mp-attendance-stage")).toHaveAttribute("data-state",phase);
  }
  await page.close();
});

test("첫 화면에는 글꼴만 미리 준비하고 관리자 미리보기와 원본은 필요할 때 불러온다",async ({page})=>{
  const captures:string[]=[];
  page.on("request",request=>{
    const url=new URL(request.url());
    if((url.searchParams.get("url") ?? url.pathname).startsWith("/product/admin-")) captures.push(url.pathname);
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto("/home");
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","start");
  await expect(page.locator('link[rel=preload][as=font][href="/fonts/MovePassHome.woff2?v=177"]')).toHaveCount(1);
  expect(captures).toHaveLength(0);
  await page.locator("#console").evaluate(node=>node.scrollIntoView({behavior:"instant"}));
  const slides=page.locator(".mp-slide img");
  await expect(slides.first()).toHaveAttribute("loading","eager");
  await slides.evaluateAll(images=>Promise.all(images.map(node=>(node as HTMLImageElement).decode())));
  expect(captures).toContain("/_next/image");
  expect(captures.some(path=>path.startsWith("/product/"))).toBe(false);
  await page.getByRole("button",{name:"운영 현황 화면 크게 보기"}).click();
  await expect(page.getByRole("dialog").getByRole("img")).toHaveJSProperty("naturalWidth",1995);
  expect(captures).toContain("/product/admin-overview.webp");
});

test("홈 시연은 로비를 공유하고 모바일 기기와 제목이 화면 안에 남는다", async ({page}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/home#tablets");
  await expect(page.locator(".mp-tablet-stage")).toHaveCSS("opacity","1");
  const room = page.locator(".mp-foyer img");
  await expect(room).toHaveJSProperty("naturalWidth",1672);
  const before = await room.evaluate(el=>el.style.transform);
  await expect.poll(()=>page.locator(".mp-tablet").evaluate(el=>{
    const r=el.getBoundingClientRect();
    return r.left>=0 && r.right<=innerWidth && Math.abs((r.left+r.right)/2-innerWidth/2)<innerWidth*.15;
  })).toBe(true);
  await page.locator("#applications").evaluate(el=>el.scrollIntoView({behavior:"instant"}));
  await expect(page.locator(".mp-application-stage")).toHaveCSS("opacity","1");
  await expect.poll(()=>room.evaluate(el=>el.style.transform)).not.toBe(before);
  await expect(page.locator("#applications h2").first()).toBeInViewport();
  await expect(page.locator("#request-preview")).toBeInViewport();
  await page.emulateMedia({reducedMotion:"reduce"});
  await expect(page.locator(".mp-scene-track")).toBeHidden();
});
