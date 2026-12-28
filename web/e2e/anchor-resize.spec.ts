import { expect, test } from "@playwright/test";

test("기기 소개에서 신청 시연 없이 바로 관리자 기능으로 넘어간다", async ({ page }) => {
  for (const prefix of ["", "/en", "/zh", "/ja"]) {
    await page.goto(prefix + "/#tablets");
    await expect(page.locator("#tablets + #console")).toHaveCount(1);
    await expect(page.locator('.mp-rail a[href="#tablets"] + a[href="#console"]')).toHaveCount(1);
    await expect(page.locator('#applications, #request-preview, a[href$="#applications"]')).toHaveCount(0);
  }
});

test("기기 연동 영상 바로 다음에 얼굴 등록 안내가 이어진다", async ({ page }) => {
  for (const prefix of ["", "/en", "/zh", "/ja"]) {
    await page.goto(prefix + "/#desk");
    const enrollment = page.locator("#desk + #kiosk");
    await expect(enrollment.locator("#kiosk-title")).toBeAttached();
    await expect(enrollment.locator(".mp-match-rate strong")).toHaveText("99.8%");
    await expect(enrollment.locator(".mp-match-rate small")).toContainText(/419.*420|420.*419/);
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
