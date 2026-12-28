import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

async function prepare(page: Page, path: string) {
  const response = await page.goto(path, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL === location.origin + "/offline-worker.js");
  return response?.status();
}

test("오프라인에서 새 탭으로 다시 열고 연결되면 원래 주소로 돌아간다", async ({ page, context }) => {
  const path = "/guide?source=offline-check#top";
  expect(await prepare(page, path)).toBe(200);
  const address = page.url();
  await context.setOffline(true);
  // The current document remains interactive until a new navigation.
  await expect(page.locator('[data-context="offline"]')).toHaveCount(0);
  const next = await context.newPage();
  const result = await next.goto(address, { waitUntil: "domcontentloaded" });
  expect(result?.status()).toBe(503);
  expect(result?.headers()["cache-control"]).toContain("no-store");
  const offline = next.locator('[data-context="offline"]');
  await expect(offline.getByRole("img", { name: "503" })).toBeVisible();
  await expect(offline.getByRole("heading")).toHaveText("인터넷 연결을 확인해 주세요");
  await expect(offline.locator(".mp-actions, button")).toHaveCount(0);
  await expect(offline.locator(".mp-digit > span").first()).toHaveCSS("background-image", /data:image\/webp/);
  expect(await next.evaluate(() => caches.keys())).toEqual([]);
  for (const width of [320, 390, 768, 1440]) {
    await next.setViewportSize({ width, height: 800 });
    expect(await next.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  const restored = next.waitForResponse(response => response.request().isNavigationRequest() && response.status() === 200);
  await context.setOffline(false);
  await restored;
  await expect(offline).toHaveCount(0);
  await expect(next).toHaveURL(address);
});

test("다국어 404로 처음 방문해도 준비되고, 복구되면 실제 응답을 표시한다", async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await prepare(page, "/zh/guide/missing")).toBe(404);
  await context.setOffline(true);
  for (const lang of ["zh", "en", "ja", "ko"]) {
    const prefix = lang === "ko" ? "" : "/" + lang;
    const response = await page.goto(prefix + "/guide/missing");
    expect(response?.status()).toBe(503);
    await expect(page.locator('[data-context="offline"]')).toHaveAttribute("lang", lang);
    await expect(page.locator(".mp-digit > span").first()).toHaveCSS("animation-name", "none");
  }
  // Requests for JSON and application data must never get the offline page.
  expect(await page.evaluate(async () => {
    const response = await fetch("/v1/tenant/info", { headers: { Accept: "application/json" } }).catch(() => null);
    return response === null;
  })).toBe(true);
  await context.setOffline(false);
  await expect(page.locator('[data-context="page"]')).toHaveAttribute("data-status", "404", { timeout: 10000 });
  expect((await page.reload())?.status()).toBe(404);
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
});
