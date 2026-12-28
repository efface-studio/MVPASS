import { expect, test } from "@playwright/test";

test("없는 페이지도 언어와 상태 코드를 유지하며 정상 경로로 돌아갈 수 있다", async ({page}) => {
  for (const [locale, title] of [
    ["ko", "페이지를 찾을 수 없어요"], ["en", "Page not found"],
    ["ja", "ページが見つかりません"], ["zh", "找不到此页面"],
  ] as const) {
    const prefix = locale === "ko" ? "" : "/" + locale;
    const response = await page.goto(prefix + "/guide/no-such-mvpass-page");
    expect(response?.status()).toBe(404);
    const screen = page.locator(".mp-recovery");
    await expect(screen).toHaveAttribute("lang", locale);
    await expect(screen.getByRole("img", {name: "404"})).toHaveText("404");
    await expect(screen.getByRole("heading", {level: 1})).toHaveText(title);
    await expect(screen.locator("main a")).toHaveCount(1);
    await expect(screen.locator("main a")).toHaveAttribute("href", "https://mvpass.kr" + (prefix || "/"));
    await expect(screen.locator("nav a").first()).toHaveAttribute("href", "https://mvpass.kr" + prefix + "/guide");
    await expect(screen.locator("header a").last()).toHaveAttribute("href", "https://mvpass.kr" + (prefix || "/") + "#faq");
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({width, height: 812});
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  }
});

test("스크립트 없이도 오류 내용과 복구 동작을 읽고 키보드로 이동할 수 있다", async ({browser, baseURL, browserName}) => {
  const context = await browser.newContext({baseURL, javaScriptEnabled: false, reducedMotion: "reduce"});
  try {
    const page = await context.newPage();
    await page.goto("/no-such-path");
    await expect(page.locator(".mp-recovery")).toHaveAttribute("data-status", "404");
    await expect(page.locator("main h1")).toBeVisible();
    const digit = page.locator(".mp-digit > span").first();
    await expect(digit).toHaveCSS("animation-name", "none");
    await expect(digit).toHaveCSS("background-image", /data:image\/webp/);
    // WebKit on macOS uses Option+Tab to include links in keyboard navigation.
    const nextLink = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    await page.keyboard.press(nextLink);
    await expect(page.locator(".mp-recovery header a").first()).toBeFocused();
    await page.keyboard.press(nextLink);
    await expect(page.locator(".mp-recovery nav a").first()).toBeFocused();
    await page.keyboard.press(nextLink);
    await expect(page.locator(".mp-recovery nav a").last()).toBeFocused();
    await page.keyboard.press(nextLink);
    await expect(page.locator("main a")).toBeFocused();
    await expect(page.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
  } finally {
    await context.close();
  }
});
