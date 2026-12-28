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
    .toEqual(["start","overview","tablets","applications","console","desk","attendance","kiosk","faq"]);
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

test("작은 화면에서 얼굴 특징 추출률과 측정 조건을 함께 표시한다", async ({page}) => {
  for (const [width,height] of [[320,568],[390,844],[844,390]] as const) {
    await page.setViewportSize({width,height});
    await page.goto("/home#kiosk");
    await expect(page.locator("html")).toHaveCSS("scroll-behavior","auto");
    await expect(page.locator("#kiosk")).toContainText("깊이 센서를 지원하는 기기");
    const stat = page.locator(".mp-extraction");
    await stat.evaluate(el => el.scrollIntoView({behavior:"instant", block:"center"}));
    await expect(stat).toBeInViewport({ratio:.99});
    await expect(stat.locator("small")).toBeInViewport({ratio:.99});
    await expect(stat.locator("strong")).toHaveCSS("color","rgb(132, 181, 255)");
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
    await section.locator(".mp-request-display").click();
    await expect(modal.locator(".mp-receipt-summary strong")).toHaveText(done);
    await page.keyboard.press("Escape");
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

test("보고서는 Excel 시트만 보여주고 PDF 지원은 문구로 안내한다",async ({page})=>{
  await page.goto("/home");
  await page.locator("#site-menu").getByRole("link",{name:"서비스 소개"}).click();
  await expect(page).toHaveURL(/#overview$/);
  const section=page.locator("#overview");
  await expect(section.locator(".mp-chart-track .mp-intro-stage")).toHaveCSS("opacity","1");
  await expect(section.locator(".mp-book-track .mp-intro-stage")).toHaveCSS("opacity","1");
  await expect(section).toContainText("행사 참가자 정보");
  await expect(section).toContainText("협의 후 추가");
  await expect(section.getByRole("link",{name:"맞춤 기능 문의"})).toHaveAttribute("href",/^mailto:contact@efface.dev/);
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

test.describe("모바일 출석 안내", () => {
  test.use({ viewport: { width:390, height:720 }, hasTouch:true, isMobile:true });

  test("출석 방법 메뉴는 즉시 얼굴인식으로 이동하고 QR 바로가기는 해당 단계를 연다", async ({page}) => {
    await page.goto("/home");
    const stage = page.locator(".mp-attendance-stage");
    const nav = page.locator("#site-menu");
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

const deskVideo = /\/product\/(desk|portrait)-\d+\.mp4(?:\?.*)?$/;

for (const [width,height,source] of [[1440,880,"desk-1920"],[390,844,"portrait-960"],[844,390,"desk-960"]] as const) {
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
  await page.goto("/policies/privacy?from=home");
  for (const code of ["en","zh","ja","ko"]) {
    await page.locator(".mp-language select").selectOption(code);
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
    await expect(section.getByRole("button")).toHaveCount(0);
    expect(await section.evaluate(el=>{
      const stage=el.querySelector("[data-take]")!.getBoundingClientRect();
      const video=el.querySelector("video")!.getBoundingClientRect();
      const specs=el.querySelector(".mp-specs")!.getBoundingClientRect();
      return video.bottom<=specs.top+1 && specs.bottom<=stage.bottom && video.height>150;
    })).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
});

for (const [width,height] of [[1440,880],[390,844]] as const) {
  test("보고서·기기·출석·등록은 스크롤에 맞춰 정방향과 역방향으로 움직인다 · "+width, async ({page})=>{
    await page.setViewportSize({width,height});
    await page.goto("/");
    const films = page.locator("[data-take] video");
    await expect(films).toHaveCount(2);
    const applications = page.locator("#applications");
    for (const step of [0,1,2,3,4,5,2,0]) {
      const p=(Math.floor(step/2)+(step%2 ? .81 : .23))/3;
      await applications.evaluate((el,progress)=>{
        const stage=el.querySelector<HTMLElement>("[data-demo]")!;
        const top=el.getBoundingClientRect().top-parseFloat(getComputedStyle(stage).top);
        scrollBy({top:top+(el.getBoundingClientRect().height-stage.offsetHeight)*progress,behavior:"instant"});
      },p);
      const preview=applications.locator("#request-preview");
      await expect(preview).toHaveAttribute("data-kind",["room","visitor","item"][Math.floor(step/2)]!);
      await expect(preview).toHaveAttribute("data-finished",String(step%2===1));
      if (step%2===0) {
        const sheet=preview.locator(".mp-request-pages[aria-hidden=false]");
        await expect(sheet.locator(".mp-demo-touch")).toHaveCSS("opacity","1");
        await expect.poll(()=>sheet.evaluate(el=>{
          const image=el.querySelector("img")!.getBoundingClientRect();
          const tap=el.querySelector(".mp-demo-touch")!.getBoundingClientRect();
          return (tap.top+tap.height/2-image.top)/image.height;
        })).toBeCloseTo(step===4 ? .606 : .585, 2);
        await expect(applications.locator(".mp-request-kinds")).toBeInViewport({ratio:.99});
      } else {
        await expect.poll(()=>preview.locator(".mp-receipt-summary").evaluate(el=>{
          const content=el.getBoundingClientRect();
          const glass=el.closest(".mp-request-glass")!.getBoundingClientRect();
          return Math.max(Math.abs(content.left+content.right-glass.left-glass.right),
            Math.abs(content.top+content.bottom-glass.top-glass.bottom))/2;
        })).toBeLessThan(1);
      }
    }
    const attendance = page.locator("#attendance");
    await expect(attendance.locator("video")).toHaveCount(0);
    for (const [progress,state] of [[.12,"face"],[.34,"matched"],[.5,"login"],[.65,"member"],[.85,"scan"],[.96,"result"],[.15,"face"]] as const) {
      await attendance.evaluate((el,p)=>{
        const stage = el.querySelector<HTMLElement>("[data-demo]")!;
        const top = el.getBoundingClientRect().top - parseFloat(getComputedStyle(stage).top);
        scrollBy({top:top + (el.getBoundingClientRect().height-stage.offsetHeight)*p,behavior:"instant"});
      },progress);
      await expect(attendance.locator("[data-demo]")).toHaveAttribute("data-state",state);
    }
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
      for (const progress of [.1,.54,1,.23]) {
        await stage.evaluate((el,p)=>{
          const track = el.parentElement!;
          const top = track.getBoundingClientRect().top - parseFloat(getComputedStyle(el).top);
          scrollBy({top:top + (track.offsetHeight - el.getBoundingClientRect().height)*p,behavior:"instant"});
        },progress);
        await expect(stage).toHaveAttribute("data-loaded","");
        await expect(page.locator(".mp-header")).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
        await expect(page.locator(".mp-header")).toHaveAttribute("data-dark","");
        await expect(clip).toBeInViewport({ratio:.8});
        if (await stage.evaluate(el=>el.classList.contains("mp-register"))) {
          await expect(stage).toHaveAttribute("data-phase", progress===1 ? "complete" : progress===.54 ? "depth" : "landmarks");
        }
        const expected = Math.min(1,progress/.96);
        await expect.poll(()=>clip.evaluate(el=>{
          const movie = el as HTMLVideoElement;
          return movie.seeking || !movie.paused ? -1 : movie.currentTime / movie.duration;
        })).toBeCloseTo(expected,1);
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
    if (width===1440) expect(images.has("/product/reception-tall.webp")).toBeFalsy();
    for (const motion of ["no-preference","reduce"] as const) {
      await page.emulateMedia({reducedMotion:motion});
      const row = page.locator("#applications .mp-requests");
      await row.evaluate(el=>{
        const section=el.closest("section")!;
        scrollBy({top:section.getBoundingClientRect().bottom-el.getBoundingClientRect().height-25,behavior:"instant"});
      });
      await expect.poll(()=>row.evaluate(el=>{
        const rect = el.getBoundingClientRect();
        const top = document.querySelector(".mp-header")!.getBoundingClientRect().bottom;
        const value = getComputedStyle(el).clipPath.match(/^inset\(([\d.]+)(%|px)/);
        if (!value) return Infinity;
        return Math.abs(rect.top+Number(value[1])*(value[2]==="%" ? rect.height/100 : 1)-top);
      })).toBeLessThan(2);
    }
    await page.locator("#attendance").evaluate(el=>el.scrollIntoView({behavior:"instant"}));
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
      ["#tablets [data-track]",160],["#applications",285],["#attendance",220],["#kiosk",175],
      ...(factor===2 ? [["#console",205] as const] : []),
    ] as const;
    for (const [selector,units] of sections) {
      const travel=await page.locator(selector).evaluate(el=>parseFloat(getComputedStyle(el,"::after").height));
      expect(travel,selector).toBeCloseTo(height*units*factor/100,0);
    }
    const film=page.locator("#desk");
    const distance=await film.evaluate(el=>el.getBoundingClientRect().height-el.firstElementChild!.getBoundingClientRect().height);
    expect(distance).toBeCloseTo(height*4.6*factor,0);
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
