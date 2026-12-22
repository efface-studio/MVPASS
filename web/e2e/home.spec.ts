import { expect, test } from "@playwright/test";

test("홈페이지는 관리자 API를 호출하지 않고 출석 과정과 관리자 화면을 보여 준다", async ({page}) => {
  const devices: string[] = [];
  const errors: string[] = [];
  page.on("request", r => { if (new URL(r.url()).pathname.startsWith("/v1/")) devices.push(r.method()); });
  page.on("pageerror", err => errors.push(err.name));
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  await expect(page.getByRole("heading",{level:1})).toContainText("얼굴 하나로");
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","start");
  await expect(page.locator(".mp-lobby")).toHaveJSProperty("naturalWidth",1672);
  await page.getByRole("link",{name:"출석 과정 보기"}).click();
  await expect(page.locator(".mp-stage")).toHaveAttribute("data-state","result");
  await expect(page.locator(".mp-done")).toHaveCSS("opacity","1");
  await page.getByRole("navigation").getByRole("link",{name:"관리자 기능"}).click();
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
  await expect(page.getByRole("heading",{level:1})).toContainText("얼굴 하나로");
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
