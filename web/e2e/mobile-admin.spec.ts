import { expect, test, type Page } from "@playwright/test";

async function fits(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const root = document.documentElement;
    const regions = document.querySelectorAll<HTMLElement>(
      ".record-list, .record-list tbody, dialog[open], .op-edit, .topbar"
    );
    return root.scrollWidth <= root.clientWidth + 1 &&
      [...regions].every(el => el.scrollWidth <= el.clientWidth + 1);
  })).toBe(true);
}

async function login(page: Page, operator: boolean) {
  const user = operator ? process.env.FP_TEST_CONTROL_LOGIN : "owner";
  const password = operator ? process.env.FP_TEST_CONTROL_PASSWORD : process.env.FP_TEST_PASSWORD;
  const org = process.env.FP_TEST_ORGANIZATION;
  if (!user || !password || !org?.startsWith("qa-") || (operator && !user.startsWith("browser-"))) {
    throw new Error("격리된 tests.browser 환경이 필요합니다.");
  }
  await page.goto(operator ? "/operator" : "/admin");
  if (!operator) await page.getByLabel("조직 코드").fill(org);
  await page.getByLabel(operator ? "운영자 아이디" : "계정", {exact:true}).fill(user);
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button", {name:"로그인"}).click();
  await page.locator(".shell").waitFor();
  await fits(page);
}

test.use({viewport:{width:320,height:680},hasTouch:true});

test("기관 관리자가 모바일에서 메뉴와 사업장 수정 창을 연다", async ({page}) => {
  await login(page, false);
  await page.getByRole("button",{name:"빠른 등록"}).tap();
  const quick = page.getByRole("dialog",{name:"빠른 등록"});
  await expect(quick).toBeVisible();
  await quick.getByRole("button",{name:"닫기"}).tap();
  await page.getByRole("button",{name:"메뉴 열기"}).tap();
  const menu = page.getByRole("dialog",{name:"전체 관리 메뉴"});
  await menu.getByRole("link",{name:"사업장",exact:true}).tap();
  const table = page.getByRole("region",{name:"사업장 표"});
  await expect(table.locator("tr").last()).toBeVisible();
  await fits(page);
  await table.getByRole("button",{name:"수정",exact:true}).first().tap();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toBeVisible();
  for (const [width,height] of [[320,680],[390,844],[844,390],[768,1024]] as const) {
    await page.setViewportSize({width,height});
    await fits(page);
  }
  await dialog.getByRole("button",{name:"취소"}).tap();
  await expect(dialog).toHaveCount(0);
});

test("운영자가 모바일 기관 설정에서 등급·기능·저장 영역으로 이동한다", async ({page}) => {
  test.skip(!process.env.FP_TEST_CONTROL_LOGIN, "운영자 테스트 DB 필요");
  await login(page, true);
  await page.getByRole("button",{name:"메뉴 열기"}).tap();
  await page.getByRole("dialog",{name:"전체 운영 메뉴"}).getByRole("link",{name:"기관 추가"}).tap();
  const jump = page.getByRole("navigation",{name:"기관 설정 바로가기"});
  for (const name of ["등급","기능","저장 검토","기본 정보"]) {
    await jump.getByRole("button",{name,exact:true}).tap();
    await expect(page.locator(".op-edit [tabindex='-1']:focus")).toBeInViewport();
    await fits(page);
  }
  await page.setViewportSize({width:1280,height:800});
  await expect(jump).toBeHidden();
  await fits(page);
});
