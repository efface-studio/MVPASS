import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

test.use({ serviceWorkers: "allow" });

const operator = process.env.FP_TEST_CONTROL_LOGIN;
const password = process.env.FP_TEST_CONTROL_PASSWORD;
const organization = process.env.FP_TEST_ORGANIZATION;
const exact = (name: string) => ({ name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", exact(name));

async function directory(page: Page) {
  if (!operator?.startsWith("browser-") || !password || !organization?.startsWith("qa-")) {
    throw new Error("격리된 운영자 및 기관이 필요합니다.");
  }
  await page.goto("/operator#list?q=" + organization);
  await page.getByLabel("운영자 아이디").fill(operator);
  await page.getByLabel("비밀번호").fill(password);
  await button(page, "로그인").click();
  const entry = page.locator(".desk-companies tbody tr");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText(organization + ".mvpass.kr");
  await entry.locator(".desk-pick").click();
  return page.locator(".desk-inspect-body");
}

test.beforeEach(() => {
  test.skip(!operator?.startsWith("browser-") || !password || !organization?.startsWith("qa-"),
    "격리된 운영자 및 기관이 필요합니다.");
});

test("운영자 화면에서 기관 사용자 정보와 상태를 변경하고 변경 이력을 확인한다", async ({page}) => {
  const entry = await directory(page);
  const title = "시험" + randomUUID().slice(0, 6);
  const number = "ws-" + randomUUID().slice(0, 8);
  const requests: string[] = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith("/v1/admin/")) requests.push(path);
  });
  await entry.getByRole("link", {name:/사용자 관리$/}).click();
  await expect(page.locator(".workspace-context")).toContainText(organization!);
  await expect(page.getByRole("heading",exact("사용자"))).toBeVisible();
  await button(page,"사용자 등록").click();
  const form = page.getByRole("dialog");
  await form.locator('input[name="name"]').fill(title);
  await form.locator('input[name="affiliation"]').fill("운영 검증");
  await form.locator('input[name="employee_no"]').fill(number);
  await form.getByRole("button",{name:/^종료 일시(?: · |$)/}).click();
  await button(page,"다음 달").click();
  await page.getByRole("dialog",{name:"종료 일시"}).getByRole("button",{name:/-15 /}).first().click();
  await button(page,"적용").click();
  // The application workflow can add this required question to the shared test site.
  const district = form.getByLabel("거주지", {exact:true});
  if (await district.isVisible()) await district.fill("검증구");
  await form.getByRole("button",exact("저장")).click();
  await expect(form).toHaveCount(0);
  await page.getByLabel("사용자 검색", {exact:true}).fill(number);
  await page.getByLabel("사용자 검색", {exact:true}).press("Enter");
  await button(page, title + " 관리").click();
  await form.getByRole("button",exact("정보 수정")).click();
  await form.locator('input[name="affiliation"]').fill("수정 확인");
  await form.getByLabel("사용자 계정 활성화").uncheck();
  await form.getByRole("button",exact("저장")).click();
  const row = page.locator(".record-list tr").filter({hasText:number});
  await expect(row).toContainText("수정 확인");
  await expect(row).toContainText("중지");
  await page.reload();
  await expect(page.getByRole("heading",exact("사용자"))).toBeVisible();
  await page.locator(".workspace-context").getByRole("link",exact("기관 설정")).click();
  await page.locator(".op-sections").getByRole("link",exact("변경 이력")).click();
  await button(page,"기관 업무").click();
  const log = page.locator(".op-journal li").filter({hasText:"사용자 수정"}).first();
  await expect(log).toContainText(operator!);
  await log.getByRole("button").click();
  await expect(form).toContainText("감사 기록 ID");
  await expect(form).not.toContainText(number);
  await expect(form).not.toContainText(title);
  expect(requests).toEqual([]);
});

test("작은 화면에서 전체 업무로 이동하며 운영자 로그아웃 시 다른 탭의 기관 화면도 닫는다", async ({page,context}) => {
  await page.setViewportSize({width:320,height:740});
  const entry = await directory(page);
  const href = await entry.getByRole("link",exact("기관 정보 수정")).getAttribute("href");
  await entry.getByRole("link",exact("기관 정보 수정")).click();
  await page.getByRole("link",{name:/기관 업무 열기$/}).click();
  await expect(page.locator(".managed-shell")).toBeVisible();
  await button(page,"메뉴 열기").click();
  await page.getByRole("dialog").getByRole("link",exact("사용자")).click();
  await expect(page.getByRole("heading",exact("사용자"))).toBeVisible();
  for (const width of [320,390,768,1360]) {
    await page.setViewportSize({width,height:840});
    await expect(page.locator(".workspace-context")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await expect(page.getByRole("link", exact("기관 설정"))).toHaveAttribute("href", "/operator"+href);
  const other = await context.newPage();
  await other.goto("/operator#list");
  await other.getByRole("button",exact("운영자 계정")).click();
  await button(other,"로그아웃").click();
  await expect(page.locator(".managed-shell")).toHaveCount(0);
  await expect(page.getByRole("heading",exact("서비스 운영자 로그인"))).toBeVisible();
});

test("같은 기관의 관리자와 메뉴가 일치하고 운영자 탭에서 나가도 기관 로그인은 유지된다", async ({page, context}) => {
  const ownerPassword = process.env.FP_TEST_PASSWORD;
  if (!organization || !ownerPassword) throw new Error("격리된 기관 관리자 설정이 필요합니다.");
  const owner = await context.newPage();
  await owner.goto("/admin");
  await owner.getByLabel("조직 코드").fill(organization);
  await owner.getByLabel("계정", {exact:true}).fill("owner");
  await owner.getByLabel("비밀번호").fill(ownerPassword);
  await button(owner,"로그인").click();
  await expect(owner.getByRole("heading",exact("운영 현황"))).toBeVisible();
  const entries = (p: Page) => p.locator('.rail a[href^="#"]').evaluateAll(
    links => links.map(link => link.getAttribute("href")),
  );
  const expected = await entries(owner);
  expect(expected).toContain("#people");
  const entry = await directory(page);
  await entry.getByRole("link",{name:/기관 업무 열기$/}).click();
  await expect(page.getByRole("heading",exact("운영 현황"))).toBeVisible();
  expect(await entries(page)).toEqual(expected);
  await button(page, "내 계정").click();
  await button(page, "로그아웃").click();
  await expect(page.getByRole("heading",exact("서비스 운영자 로그인"))).toBeVisible();
  await owner.reload();
  await expect(owner.getByRole("heading",exact("운영 현황"))).toBeVisible();
  await expect(owner.locator(".workspace-context")).toHaveCount(0);
});
