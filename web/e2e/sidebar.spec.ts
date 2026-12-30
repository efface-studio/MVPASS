import { expect, test, type Locator, type Page } from "@playwright/test";

async function checkResize(page: Page, rail: Locator) {
  const grip = rail.getByRole("separator", {name:"사이드바 너비 조절"});
  const defaultWidth = (await rail.boundingBox())!.width;
  const start = async (delta: number) => {
    const box = (await grip.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + delta, y, {steps:4});
  };
  await expect(rail).toHaveCSS("border-top-right-radius","10px");
  await expect(rail).toHaveCSS("border-bottom-right-radius","10px");
  await start(50);
  await expect(rail).toHaveCSS("width", (defaultWidth + 50) + "px");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(rail).toHaveCSS("width", defaultWidth + "px");
  await start(-40);
  await page.mouse.up();
  const preferred = defaultWidth - 40;
  await expect(grip).toHaveAttribute("aria-valuenow", String(preferred));
  await page.reload();
  await expect(rail).toHaveCSS("width", preferred + "px");
  await page.getByRole("button",{name:"사이드바 접기"}).click();
  await page.getByRole("button",{name:"사이드바 펼치기"}).click();
  await expect(rail).toHaveCSS("width", preferred + "px");
  await page.setViewportSize({width:1024,height:640});
  await expect(rail).toHaveAttribute("data-compact", "true");
  await page.setViewportSize({width:1360,height:860});
  await expect(rail).toHaveCSS("width", preferred + "px");
  await grip.press("ArrowRight");
  await expect(rail).toHaveCSS("width", (preferred + 10) + "px");
  await grip.press("Home");
  await expect(rail).toHaveCSS("width", "88px");
  await grip.press("End");
  await expect(rail).toHaveCSS("width", "420px");
  expect(await page.locator(".workarea").evaluate(el=>el.getBoundingClientRect().left)).toBe(420);
  await grip.press("Enter");
  await expect(rail).toHaveCSS("width", defaultWidth + "px");
}

async function checkSelection(container: Locator) {
  const link = container.locator("a[aria-current]");
  await link.hover();
  await expect(link).toHaveCSS("color","rgb(255, 255, 255)");
  expect(await link.evaluate(el => {
    const rgb = getComputedStyle(el).backgroundColor.match(/\d+/g)?.slice(0,3).map(Number) ?? [];
    const luma = rgb.reduce((s, n, i) => s + [.2126,.7152,.0722][i]! *
      (n < 11 ? n/3294.6 : ((n/255+.055)/1.055)**2.4), 0);
    return 1.05 / (luma + .05);
  })).toBeGreaterThanOrEqual(4.5);
}

for (const operator of [false, true]) {
  test((operator ? "운영자" : "기관 관리자") + " 사이드바를 넓히고 줄여도 메뉴와 본문이 겹치지 않는다", async ({ page }) => {
    const organization = process.env.FP_TEST_ORGANIZATION;
    const username = operator ? process.env.FP_TEST_CONTROL_LOGIN : "owner";
    const password = operator ? process.env.FP_TEST_CONTROL_PASSWORD : process.env.FP_TEST_PASSWORD;
    test.skip(operator && !username, "격리된 운영자 테스트 계정이 필요합니다.");
    if (!organization?.startsWith("qa-") || !username || !password || (operator && !username.startsWith("browser-"))) {
      throw Error("격리된 브라우저 계정이 필요합니다.");
    }
    const counts = operator ? { inquiries: 103, approvals: 2 } : { applications: 103, clubs: 2 };
    await page.route("**/menu-counts**", route => route.fulfill({json: counts}));
    await page.goto(operator ? "/operator" : "/admin");
    if (!operator) await page.getByLabel("조직 코드").fill(organization);
    await page.getByLabel(operator ? "운영자 아이디" : "계정", {exact:true}).fill(username);
    await page.getByLabel("비밀번호").fill(password);
    await page.getByRole("button", {name:"로그인",exact:true}).click();
    const rail = page.locator(".shell > .rail");
    await expect(rail).toBeVisible();
    const top = page.getByRole("button",{name:"상단 메뉴",exact:true});
    const side = page.getByRole("button",{name:"사이드 메뉴",exact:true});
    await expect(side).toHaveAttribute("aria-pressed","true");
    const name = operator ? "도입 문의" : "신청 관리";
    const queue = rail.getByRole("link",{name,exact:true});
    await expect(queue.locator(".menu-count")).toHaveText("99+");
    await expect(queue).toHaveAccessibleDescription(/확인할 업무 103건/);
    const heading = rail.getByRole("button",{name:operator?"운영 관리":"업무",exact:true});
    await heading.click();
    await expect(queue).toBeHidden();
    await expect(heading).toHaveAccessibleDescription("확인할 업무 105건");
    await heading.click();
    await checkResize(page,rail);
    await checkSelection(rail);
    const identity = page.locator(operator ? ".topbar .op-badge" : ".topbar .workspace-organization");
    await expect(identity).toBeVisible();
    await page.evaluate(()=>document.fonts.ready);
    const labelStyle = () => identity.evaluate(el=>{
      const {fontSize,fontWeight,lineHeight,color} = getComputedStyle(el);
      const {x,y} = el.getBoundingClientRect();
      return {text:el.textContent,fontSize,fontWeight,lineHeight,color,x,y};
    });
    const initial = await labelStyle();
    await top.press("Enter");
    await expect(rail).toBeHidden();
    await expect(identity).toBeVisible();
    expect(await labelStyle()).toEqual(initial);
    if (operator) await expect(page.locator(".topbar").getByText("서비스 운영",{exact:true})).toHaveCount(1);
    const groups = page.getByRole("navigation",{name:"업무 영역"});
    await expect(groups.getByRole("link",{name:"업무",exact:true})).toHaveAccessibleDescription("확인할 업무 105건");
    await expect(page.locator(".workspace-subnav").getByRole("link",{name,exact:true}).locator(".menu-count")).toHaveText("99+");
    await groups.getByRole("link",{name:operator?"기관 설정":"기관 관리",exact:true}).click();
    const bar = page.locator(".workspace-subnav");
    const target = operator ? "등급·기능" : "사업장";
    await bar.getByRole("link",{name:target,exact:true}).click();
    await expect(bar.locator('[aria-current=page]')).toHaveAccessibleName(target);
    await checkSelection(groups);
    await checkSelection(bar);
    const address = page.url();
    const longName = "중구청소년센터 청소년문화활동 지원본부";
    const longSite = "중구청소년센터 신관 청소년 문화활동 지원실";
    if (!operator) {
      await page.route("**/v1/admin/me", async route=>{
        const response = await route.fetch();
        const session = await response.json();
        await route.fulfill({response,json:{...session,organization:longName}});
      });
      await page.route(/\/admin\/sites$/, async route=>{
        const response = await route.fetch();
        const sites: {name:string}[] = await response.json();
        await route.fulfill({response, json:sites.map((s,i)=>i ? s : {...s, name:longSite})});
      });
    }
    await page.reload();
    await expect(top).toHaveAttribute("aria-pressed","true");
    await expect(bar.locator('[aria-current=page]')).toHaveAccessibleName(target);
    if (!operator) {
      await expect(identity).toHaveAttribute("title",longName);
      await page.getByRole("button",{name:"사업장 범위", exact:true}).click();
      await page.getByRole("option",{name:longSite}).click();
      await expect(page.locator(".topbar .workspace-picker")).toContainText(longSite);
    }
    for (const width of [1600,1440,1439,1360,1350,1261,1200,1199,1160,1131,1130,1024,941,940,390,320]) {
      await page.setViewportSize({width,height:810});
      if (width > 940) {
        await expect(bar).toBeVisible();
        await expect(identity).toBeVisible();
        await expect(identity).toHaveText(operator ? "서비스 운영" : longName);
        await expect(identity).toHaveCSS("font-size",initial.fontSize);
        expect(await identity.evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(operator ? 50 : 80);
        expect(await page.locator(".topbar .tools").evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
        const home = page.locator(".topbar .brand-link");
        expect(await home.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
        expect(await page.locator(".topbar .directory-search").evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
        expect(await page.locator(".topbar").evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
        expect(await bar.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
        expect(await groups.boundingBox().then(rect=>!!rect&&rect.width>0)).toBe(true);
        expect(await page.locator(".workarea").evaluate(el=>el.getBoundingClientRect().x)).toEqual(0);
      } else {
        await expect(bar).toBeHidden();
        await expect(top).toBeHidden();
        await page.getByRole("button",{name:"메뉴 열기"}).click();
        await expect(page.locator("dialog.drawer [aria-current=page]")).toHaveAccessibleName(target);
        await page.keyboard.press("Escape");
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
    await page.setViewportSize({width:1360,height:810});
    await bar.getByRole("button",{name:"전체 메뉴"}).click();
    await page.keyboard.press("Escape");
    await side.press("Space");
    await expect(rail.locator('[aria-current=page]')).toHaveAccessibleName(target);
    await expect(page).toHaveURL(address);
    await page.reload();
    await expect(side).toHaveAttribute("aria-pressed","true");
    for (const width of [1600,1360,1160,1024,941,940,390,320]) {
      await page.setViewportSize({width,height:790});
      if (width > 940) {
        await expect(rail).toBeVisible();
        await expect(identity).toBeVisible();
        await expect(identity).toHaveCSS("font-size",initial.fontSize);
        if (width >= 1160) {
          expect((await rail.boundingBox())!.width).toBe(208);
          await page.getByRole("button",{name:"사이드바 접기"}).press("Enter");
          await expect(rail).toHaveCSS("width","120px");
          await page.getByRole("button",{name:"사이드바 펼치기"}).press("Enter");
        }
        expect(await rail.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
        expect(await rail.locator("a").evaluateAll(links=>links.every(a=>a.scrollWidth<=a.clientWidth))).toBe(true);
      } else {
        await expect(rail).not.toBeVisible();
        await page.getByRole("button",{name:"메뉴 열기"}).click();
        await expect(page.locator("dialog.drawer")).toBeVisible();
        await page.keyboard.press("Escape");
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
  });
}
