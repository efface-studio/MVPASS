import { expect, test } from "@playwright/test";

test("홈페이지는 관리자 API를 호출하지 않고 출석 과정과 관리자 화면을 보여 준다", async ({page}) => {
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
  await page.locator("#check-in").evaluate(node => node.scrollIntoView({behavior:"instant"}));
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","result");
  await expect(page.locator(".mp-done")).toHaveCSS("opacity","1");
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
  await page.getByRole("link",{name:"MovePass 서비스 소개"}).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole("heading",{level:1})).toContainText("두 손 가볍게.");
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

test("스크롤 방향에 맞춰 기기와 관리 화면을 바꾸고 iOS에서 출석 결과를 표시한다", async ({page}) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  await page.goto("/home");
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state", "start");
  expect(await page.locator("#check-in").evaluate(node => Math.round(node.getBoundingClientRect().top))).toBe(Math.round(860 * 3.66));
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

  await scrollToPosition("tablets", 0.95);
  await expect(page.locator(".mp-galaxy")).toHaveCSS("opacity", "1");
  await expect(page.locator("#tablets")).toContainText("아이폰과 갤럭시 폰");
  await expect(page.locator(".mp-specs")).toContainText("iPadOS 16");
  await expect(page.locator(".mp-specs")).toContainText("Android 10");
  await scrollToPosition("kiosk", .56);
  const guide = page.locator(".mp-register");
  await expect(guide).toHaveAttribute("data-state","left");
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
    await expect(page.getByRole("tabpanel")).toHaveAccessibleName(label);
    // Stop just before and after a boundary, including on reverse scroll.
    await expect.poll(() => hero.evaluate(root => {
      const slide = root.querySelector('.mp-slide[aria-hidden="false"]');
      const view = root.querySelector(".mp-view");
      if (!slide || !view) return Infinity;
      return Math.abs(slide.getBoundingClientRect().left - view.getBoundingClientRect().left);
    })).toBeLessThan(.8);
  }
  await scrollToPosition("privacy", 0.02);
  const phone = page.locator("#privacy .mp-phone");
  await expect(phone).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(phone.locator(".mp-ios img").first()).toHaveAttribute("src", "/product/ios-ready.webp");
  await expect(page.locator(".mp-phone-stage")).toHaveAttribute("data-state", "ready");
  await scrollToPosition("privacy", 0.89);
  await expect(phone.locator(".mp-ios img").last()).toHaveCSS("opacity", "1");
  await expect(page.locator(".mp-phone-stage")).toHaveAttribute("data-state", "checked");
  await expect(page.locator("footer img")).toHaveAttribute("src", "/mvpass.svg");
  await expect(page.locator("footer")).toContainText("이페이스(efface)가 운영");
  await expect(page.locator("footer address a")).toHaveAttribute("href","mailto:contact@efface.dev");
  await expect(page.locator(".mp-privacy-notes")).toContainText("얼굴 특징값을 암호화");
  expect(errors).toEqual([]);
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
  await expect(page.locator(".mp-privacy-notes p").last()).toHaveCSS("opacity", "1");
  await page.emulateMedia({reducedMotion:"no-preference"});
  await expect(page.locator(".mp-tour-stage")).toHaveCSS("position", "sticky");
  await expect(page.locator(".mp-phone-stage")).toHaveAttribute("data-state", "ready");
});

test("큰 화면에서 역스크롤과 중간 새로고침으로 두 소개 화면이 겹치지 않는다", async ({page}) => {
  await page.setViewportSize({ width: 2402, height: 1233 });
  await page.goto("/home");
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state", "start");
  const frames = await page.evaluate(async () => {
    const hero = document.querySelector<HTMLElement>(".mp-scene")!;
    const copy = document.querySelector<HTMLElement>(".mp-copy")!;
    const incoming = document.querySelector<HTMLElement>(".mp-tablet-stage")!;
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
  await expect(page.locator(".mp-tablet-stage")).toHaveCSS("opacity","1");
  await page.reload();
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state",/^(start|result)$/);
  // WebKit can restore the top when reloading before updating scroll history.
  // Check the actual restored position, then reload at a named location.
  if (await page.evaluate(() => window.scrollY === 0)) {
    await expect(page.locator(".mp-copy")).toHaveCSS("opacity","1");
    await expect(page.locator(".mp-tablet-stage")).toHaveCSS("opacity","0");
  } else {
    await expect(page.locator(".mp-tablet-stage")).toHaveCSS("opacity","1");
    await expect(page.locator(".mp-copy")).toHaveCSS("opacity","0");
  }
  await page.getByRole("navigation").getByRole("link", {name:"키오스크", exact:true}).click();
  await expect(page).toHaveURL(/#tablets$/);
  await expect(page.locator(".mp-tablet-stage")).toHaveCSS("opacity","1");
  await page.reload();
  await expect(page.locator(".mp-tablet-stage")).toHaveCSS("opacity","1");
  await expect(page.locator(".mp-copy")).toHaveCSS("opacity","0");
  await expect(page.locator(".mp-header")).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
});

test("제품 영상은 지연 로드하고 동작 줄이기에서는 정지 화면을 표시한다", async ({page}) => {
  const media = new Set<string>();
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.endsWith(".mp4")) media.add(path);
  });
  await page.goto("/home");
  await expect(page.locator(".mp-film-stage")).toHaveAttribute("data-state","title");
  const player = page.locator("#film video");
  expect(media.size).toBe(0);
  await page.locator("#film").evaluate(node => node.scrollIntoView({behavior:"instant"}));
  if (await player.evaluate(video => video instanceof HTMLVideoElement && video.canPlayType("video/mp4") !== "")) {
    await expect(player).toHaveAttribute("data-ready","");
    expect([...media]).toEqual(["/product/showcase.mp4"]);
  }
  await page.locator("#console").evaluate(node => node.scrollIntoView({behavior:"instant"}));
  await expect(page.locator(".mp-film-stage")).toHaveAttribute("data-shot","complete");
  await page.locator("#film").evaluate(node => node.scrollIntoView({behavior:"instant"}));
  await expect(page.locator(".mp-film-stage")).toHaveAttribute("data-shot","lens");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(player).not.toHaveAttribute("src",/.+/);
  await expect(page.locator(".mp-shot-complete")).toHaveCSS("opacity","1");
});

test("얼굴 등록과 인증은 마지막 등급에만 포함하고 미포함 항목은 X로 구분한다", async ({page}) => {
  await page.goto("/home#pricing");
  const matrix = page.getByRole("table", { name: "등급별 구매 비용 및 기능 비교" });
  const rows = matrix.locator(".mp-feature").filter({hasText: "얼굴"});
  await expect(rows.getByRole("rowheader")).toHaveText([
    "키오스크 얼굴 등록", "얼굴인식 출석 인증", "얼굴인식 예약 이용 인증",
    "얼굴인식 후 이름·소속 표시", "등록한 얼굴 정보의 기기 간 동기화", "오프라인 얼굴인식 출석 기록 동기화",
  ]);
  for (const row of await rows.all()) {
    await expect(row.getByRole("cell")).toHaveText(["미포함", "미포함", "포함"]);
    await expect(row.locator(".lucide-x")).toHaveCount(2);
    await expect(row.locator(".lucide-check")).toHaveCount(1);
  }
  await expect(page.locator(".mp-plan-key .lucide-x")).toBeVisible();
  await expect(matrix.locator(".lucide-minus")).toHaveCount(0);
  const qr = matrix.getByRole("row").filter({hasText:"QR 출석"});
  await expect(qr.getByRole("cell")).toHaveText(["포함", "포함", "포함"]);
  const manual = matrix.getByRole("row").filter({hasText:"담당자 수동 출석 처리"});
  await expect(manual.getByRole("cell")).toHaveText(["포함", "포함", "포함"]);
  await expect(page.locator("#pricing")).toContainText("기관·단체·센터 등급에서만");
});

test("구매 비용과 유지보수비를 구분하고 화면 크기가 바뀌어도 등급별 제목을 고정한다", async ({page}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/home");
  await page.getByRole("navigation").getByRole("link",{name:"구매 안내"}).click();
  const matrix=page.getByRole("table",{name:"등급별 구매 비용 및 기능 비교"});
  await expect(matrix.getByRole("columnheader")).toHaveCount(4);
  await expect(page.locator(".mp-plan-key small")).toHaveText("예시 금액 · 부가세(VAT) 별도");
  await expect(page.locator("#pricing")).not.toContainText("부가세 포함 여부");
  await expect(matrix.locator(".mp-feature")).toHaveCount(32);
  await expect(matrix.getByRole("row").filter({hasText:"일시 구매"}).getByRole("cell")).toHaveText(["3,500,000원","7,000,000원","10,000,000원"]);
  await expect(matrix.getByRole("row").filter({hasText:"유지보수 1년 약정"}).getByRole("cell")).toHaveText(["125,000원/월","250,000원/월","275,000원/월"]);
  await expect(matrix.getByRole("row").filter({hasText:"유지보수 3년 약정"}).getByRole("cell")).toHaveText(["75,000원/월","200,000원/월","225,000원/월"]);
  const option=page.getByRole("complementary",{name:"기관 홈페이지 제작 선택 상품"});
  await expect(option).toContainText("월 175,000원");
  await expect(option).toContainText("월 150,000원");
  await expect(option).toContainText("연 180만 원");
  await expect(option).toContainText("프로그램 안내·신청");
  await expect(option.getByRole("link",{name:"홈페이지 제작 문의"})).toHaveAttribute("href",/^mailto:contact@efface\.dev/);
  for (const n of [12,36]) {
    const cells=matrix.getByRole("row").filter({hasText:n===12?"1년 분납":"3년 분납"}).getByRole("cell");
    await expect(cells).toHaveCount(3);
    await expect(cells.nth(1)).toContainText(n===12?"598,000원/월총 7,176,000원":"210,000원/월총 7,560,000원");
    for(const cell of await cells.allTextContents()) {
      const [monthly,total]=cell.match(/[0-9,]+/g)?.map(value=>Number(value.replaceAll(",",""))) ?? [];
      expect((monthly??0)*n).toBe(total);
    }
  }
  const row=matrix.getByRole("row").filter({hasText:"온라인·현장 대관 신청"});
  await expect(row.getByRole("cell")).toHaveText(["미포함","포함","포함"]);
  await expect(matrix.getByRole("row").filter({hasText:"지정 서식 Excel 출력 기능"}).getByRole("cell")).toHaveText(["미포함","맞춤 제작","맞춤 제작"]);
  await expect(matrix.getByRole("row").filter({hasText:"지정 서식 PDF 출력 기능"}).getByRole("cell")).toHaveText(["맞춤 제작","맞춤 제작","맞춤 제작"]);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320,390,681,768,1024,1280,1360,1680]) {
    await page.setViewportSize({width,height:810});
    await expect(page.locator(".mp-plan-key small")).toBeVisible();
    expect(await matrix.evaluate(node=>node.getBoundingClientRect().right<=innerWidth)).toBe(true);
    expect(await matrix.locator(".mp-costs td").evaluateAll(cells =>
      cells.every(cell => cell.scrollWidth <= cell.clientWidth + 1)
    )).toBe(true);
    await matrix.evaluate(node=>window.scrollTo({top:node.getBoundingClientRect().top+window.scrollY+700,behavior:"instant"}));
    await expect.poll(()=>page.evaluate(()=>{
      const height=document.querySelector(".mp-header")!.getBoundingClientRect().height;
      const top=document.querySelector(".mp-plans thead")!.getBoundingClientRect().top;
      const cover=document.querySelector(".mp-reading-edge")!.getBoundingClientRect();
      return cover.top===0 && Math.abs(cover.bottom-height)<1 && Math.abs(top-height)<1;
    })).toBe(true);
  }
  await expect(page.locator("#pricing")).toContainText("서버 관리와 정기 점검");
  await expect(page.locator("#pricing")).toContainText("예시 금액");
  await expect(page.locator("#pricing")).toContainText("개인정보를 지운 빈 양식을 보내 주세요");
  await expect(page.locator("#pricing")).toContainText("베이직은 PDF, 스탠다드와 기관·단체·센터는 Excel과 PDF");
  const inquiry=await page.getByRole("link",{name:"양식 맞춤 제작 문의"}).getAttribute("href");
  expect(decodeURIComponent(inquiry??"")).toContain("개인정보를 지운 빈 양식");
  await expect(page.locator("#pricing tfoot a").first()).toHaveAttribute("href",/^mailto:contact@efface\.dev/);
});
