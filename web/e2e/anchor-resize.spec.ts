import { expect, test } from "@playwright/test";

test("기기 소개에서 신청 시연 없이 바로 관리자 기능으로 넘어간다", async ({ page }) => {
  for (const prefix of ["", "/en", "/zh", "/ja"]) {
    await page.goto(prefix + "/#tablets");
    await expect(page.locator("#tablets + #console")).toHaveCount(1);
    await expect(page.locator('.mp-rail a[href="#tablets"] + a[href="#console"]')).toHaveCount(1);
    await expect(page.locator('#applications, #request-preview, a[href$="#applications"]')).toHaveCount(0);
  }
});

for (const width of [390, 1440]) {
  test(`메뉴와 로고는 중간 영상을 넘기고 새로고침은 읽던 위치를 유지한다 · ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => {
      addEventListener("scroll", () => performance.mark("home-scroll-" + scrollY), { passive: true });
    });
    const ready = async () => {
      await expect(page.locator(".mp-menu")).toBeEnabled();
      await page.evaluate(() => new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    };
    const direct = async (selector: string, target: string) => {
      await page.evaluate(() => performance.clearMarks());
      await page.locator(selector).click();
      await expect(page).toHaveURL(new RegExp(target + "$"));
      await expect(page.locator(target)).toBeInViewport();
      await ready();
      const positions = await page.evaluate(() => performance.getEntriesByType("mark")
        .filter(mark => mark.name.startsWith("home-scroll-"))
        .map(mark => Math.abs(Number(mark.name.slice("home-scroll-".length)) - scrollY)));
      expect(positions.every(offset => offset <= 2), "중간 위치로 스크롤됨").toBe(true);
    };
    const reloadHere = async () => {
      await ready();
      const previous = await page.evaluate(() => ({ url: location.href, top: scrollY }));
      await page.reload();
      await ready();
      await expect(page).toHaveURL(previous.url);
      await expect.poll(() => page.evaluate(y => Math.abs(scrollY - y), previous.top)).toBeLessThan(3);
    };

    await page.goto("/");
    await ready();
    await page.evaluate(() => window.scrollTo(0, document.body.offsetHeight * 0.65));
    await reloadHere();
    if (width < 1081) await page.locator(".mp-menu").click();
    await direct('#site-menu a[href="#faq"]', "#faq");
    await page.evaluate(() => window.scrollBy(0, -2180));
    await reloadHere();
    if (width < 1081) await page.locator(".mp-menu").click();
    await direct('#site-menu a[href="#overview"]', "#overview");
    if (width >= 1081) await direct('.mp-rail a[href="#kiosk"]', "#kiosk");
    await direct(".mp-wordmark", "#start");
    await page.evaluate(() => window.scrollTo(0, document.body.offsetHeight * 0.35));
    await reloadHere();
    await page.evaluate(() => window.scrollTo(0, 0));
    await reloadHere();
  });
}

test("얼굴 대조 상세는 스크립트 준비 직후 첫 클릭에 열리고 닫힌다", async ({page})=>{
  await page.setViewportSize({width:360,height:800});
  await page.emulateMedia({reducedMotion:"reduce"});
  let release!:()=>void;
  const ready=new Promise<void>(resolve=>{release=resolve;});
  await page.route("**/_next/static/**/*.js*",async route=>{
    await ready;
    await route.continue();
  });
  const trigger=page.locator("#kiosk .mp-match-rate button");
  try{
    await page.goto("/en/#kiosk",{waitUntil:"commit"});
    await expect(trigger).toBeAttached();
    await expect(trigger).toBeDisabled();
  }finally{
    release();
  }
  await expect(trigger).toBeEnabled();
  await trigger.click();
  const dialog=page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button",{name:"Close",exact:true}).click();
  await expect(dialog).toBeHidden();
});

test("기기 연동 영상 바로 다음에 얼굴 등록 안내가 이어진다", async ({ page }) => {
  const locales = ["", "/en", "/zh", "/ja"];
  // Compile each localized entry before comparing the anchors in WebKit.
  for (const prefix of locales) await page.request.get(prefix + "/");
  for (const prefix of locales) {
    await page.goto(prefix + "/#desk");
    await expect(page.locator(".mp-menu")).toBeEnabled();
    const enrollment = page.locator("#desk + #kiosk");
    await expect(enrollment.locator("#kiosk-title")).toBeAttached();
    await expect(enrollment.locator(".mp-match-rate strong")).toHaveText("99.967%");
    await expect(enrollment.locator(".mp-match-rate")).toContainText("264,624");
    await expect(enrollment.locator(".mp-match-rate small")).toContainText(/3D/);
    await expect(enrollment.locator(".mp-match-rate small")).toContainText("99.8%");
    await expect(enrollment.locator(".mp-match-rate small")).toContainText("97.571%");
    const details = enrollment.locator(".mp-match-rate-method");
    await expect(details).toContainText("25,235 / 25,272");
    await expect(details).toContainText("Android");
    for (const number of ["264,537 / 264,624", "422,301 / 432,816", "2,112", "87", "99.85%"]) {
      await expect(details).toContainText(number);
    }
    await expect(details.locator("summary")).toContainText(/갤럭시|Galaxy/);
    await expect(enrollment).not.toContainText("98.3%");
    await expect(page.locator('#attendance, a[href$="#attendance"], a[href$="#member-login"], .mp-auth-anchor')).toHaveCount(0);
    await expect(page.locator('.mp-rail a[href="#desk"] + a[href="#kiosk"]')).toHaveCount(1);
    await expect(page.locator("#start .mp-verified")).toHaveCount(1);
  }
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test("화면 회전과 되돌리기 뒤에도 얼굴 등록 안내와 기기 연동 영상 사이에 빈 구간이 없다 · "+reducedMotion, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/home#kiosk");
    const enrollment = page.locator("#kiosk");
    await expect(enrollment).toBeInViewport();
    for (const [width, height] of [[844, 390], [390, 844], [1440, 880]] as const) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => enrollment.evaluate(el => {
        const previous = el.previousElementSibling!;
        return Math.abs(el.getBoundingClientRect().top - previous.getBoundingClientRect().bottom);
      })).toBeLessThan(2);
      await enrollment.evaluate(el => el.scrollIntoView({ behavior: "instant" }));
      await expect(enrollment.locator("#kiosk-title")).toBeInViewport();
      await expect(page).toHaveURL(/#kiosk$/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  });
}

test("기기와 등록 문구가 관리자 안내와 같은 제목·본문 서체를 사용한다", async ({page})=>{
  await page.goto("/#tablets");
  for (const [width,height] of [[1916,1152],[1440,900],[390,844],[844,390]] as const) {
    await page.setViewportSize({width,height});
    const styles=await page.evaluate(()=>{
      function sample(selector:string) {
        const style=getComputedStyle(document.querySelector(selector)!);
        return [style.fontFamily,style.fontSize,style.fontWeight,style.lineHeight,style.letterSpacing];
      }
      return [
        sample(".mp-console-story h3"),sample(".mp-device-copy h2"),sample(".mp-register h2"),
        sample(".mp-console-story p"),sample(".mp-device-copy p"),sample(".mp-register p"),
      ];
    });
    expect(styles[1]).toEqual(styles[0]);
    expect(styles[2]).toEqual(styles[0]);
    expect(styles[4]).toEqual(styles[3]);
    expect(styles[5]).toEqual(styles[3]);
  }
});
