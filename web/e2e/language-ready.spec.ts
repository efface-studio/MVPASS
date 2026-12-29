import {expect, test} from "@playwright/test";

test("언어 메뉴는 스크립트 준비 전에는 비활성이고 준비 직후 첫 클릭부터 열린다", async ({page}) => {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => {release = resolve;});
  await page.route("**/_next/static/**/*.js*", async route=>{
    await waiting;
    await route.continue();
  });
  const picker = page.locator(".mp-language");
  try {
    await page.goto("/en/policies/privacy?from=home", {waitUntil:"commit"});
    await expect(picker).toBeAttached();
    await expect(picker).toBeDisabled();
  } finally {
    release();
  }
  await expect(picker).toBeEnabled();
  await picker.click();
  await expect(page.getByRole("option",{name:"简体中文", exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toBeFocused();
});
