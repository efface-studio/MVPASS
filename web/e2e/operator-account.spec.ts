import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const login = process.env.FP_TEST_CONTROL_LOGIN;
const password = process.env.FP_TEST_CONTROL_PASSWORD;
const exact = (name: string) => ({ name, exact: true });
test.use({ serviceWorkers: "block" });
test.beforeEach(() => {
  test.skip(!login?.startsWith("browser-") || !password, "격리된 운영자 계정이 필요합니다.");
});

async function signIn(page: Page) {
  if (!login?.startsWith("browser-") || !password) throw Error("테스트 운영자만 사용할 수 있습니다.");
  await page.goto("/operator#account");
  await page.getByLabel("운영자 아이디").fill(login);
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button", exact("로그인")).click();
  await expect(page.getByRole("heading", exact("내 계정"))).toBeVisible();
}

test("다른 브라우저의 로그인만 종료하고 현재 계정에 처리 결과가 표시된다", async ({page, browser, baseURL}) => {
  const peer = await browser.newPage({ baseURL, serviceWorkers: "block" });
  try {
    await signIn(peer);
    await signIn(page);
    const sessions = page.getByRole("button", exact("다른 접속 종료"));
    await expect(sessions).toBeEnabled();
    await sessions.click();
    const confirm = page.getByRole("dialog", exact("다른 접속 종료"));
    await expect(confirm).toContainText("현재 브라우저");
    await page.keyboard.press("Escape");
    await expect(sessions).toBeFocused();
    await sessions.click();
    await confirm.getByRole("button", exact("접속 종료")).click();
    await expect(sessions).toBeDisabled();
    await expect(page.locator(".security-log li").first()).toContainText("다른 접속 종료");
    await peer.reload();
    await expect(peer.getByRole("heading", exact("서비스 운영자 로그인"))).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", exact("내 계정"))).toBeVisible();
    await expect(page.locator(".security-line time")).toBeVisible();
  } finally {
    await peer.close();
  }
});

test("좁은 화면과 느린 요청에서도 로그인 관리와 비밀번호 확인을 이용할 수 있다", async ({page}) => {
  let done!: () => void;
  const wait = new Promise<void>(resolve => { done = resolve; });
  await page.route("**/v1/platform/account/activity", async route => {
    await wait;
    await route.continue();
  });
  await page.setViewportSize({width:320, height:680});
  await signIn(page);
  const activity = page.getByRole("region", exact("최근 보안 활동"));
  await expect(activity.getByRole("status")).toHaveAccessibleName("불러오는 중");
  await expect(page.getByRole("button", exact("다른 접속 종료"))).toBeDisabled();
  done();
  await expect(activity.locator("li").first()).toContainText("운영자 로그인");
  for (const width of [320, 390, 820, 1000, 1360]) {
    await page.setViewportSize({width, height:780});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.setViewportSize({width:320, height:640});
  await page.getByRole("button", exact("비밀번호 변경")).click();
  const form = page.getByRole("dialog", exact("운영자 비밀번호 변경"));
  const field = form.getByLabel("현재 비밀번호", { exact:true });
  await field.fill(randomUUID());
  await form.getByRole("button", exact("현재 비밀번호 보기")).click();
  await expect(field).toHaveAttribute("type","text");
  await form.getByRole("button", exact("현재 비밀번호 숨기기")).click();
  await expect(field).toHaveAttribute("type","password");
  await form.getByLabel("새 비밀번호", {exact:true}).fill(randomUUID());
  await form.getByLabel("새 비밀번호 확인", {exact:true}).fill(randomUUID());
  await form.getByRole("button", exact("비밀번호 변경")).click();
  await expect(form.getByRole("alert")).toHaveText("비밀번호 확인이 일치하지 않습니다.");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});
