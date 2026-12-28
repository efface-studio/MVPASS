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

test("운영자가 승인 대기 기기만 확인한 뒤 승인 이력의 이전 만료 시각을 조회한다", async ({page}) => {
  test.skip(!process.env.FP_TEST_CONTROL_LOGIN, "운영자 테스트 설정이 필요합니다.");
  const item = {
    org_id: "4c9ed385-9c68-4c4e-819a-63fd535c83de", organization: "가상 교육관", site_id: "site", site: "본점",
    device_id: "75f3a197-4f0a-4456-a63b-4168a8a6cb13", device: "로비", login: "kiosk", slug: "test-center",
    moveface: false, app_version: "0.5.8", last_seen: null, status: "pending",
    revision: "b".repeat(64), expires: null, reason: null, can_stop: false,
  };
  await page.route("**/v1/platform/face-approvals**", async route => {
    expect(route.request().method()).toBe("GET");
    const pending = new URL(route.request().url()).searchParams.get("status") === "pending";
    const other = {...item, device_id:"other", device:"온라인 단말", login:"other", status:"active"};
    await route.fulfill({json:{today:"2028-02-28",latest:"2038-02-27",total:pending?1:2,items:pending?[item]:[item,other]}});
  });
  await page.route("**/v1/platform/changes**", route => route.fulfill({json:{total:1, items:[{
    id:1, login:"test-operator", name:item.organization, org_id:item.org_id, action:"face.extended",
    created_at:"2028-02-28T08:30:00Z", snapshot:{...item, previous_expires:1824764400,expires:1856300400},
  }]}}));
  await login(page,true);
  await page.getByRole("button",{name:"메뉴 열기"}).tap();
  await page.getByRole("dialog").getByRole("link",{name:"운영 현황",exact:true}).tap();
  await page.getByRole("link",{name:/얼굴인식 기기 승인.*1대/}).tap();
  await expect(page.getByLabel("승인 상태")).toHaveValue("pending");
  await expect(page.getByText("test-center.kiosk")).toBeVisible();
  await expect(page.getByText("test-center.other")).toHaveCount(0);
  await fits(page);
  await page.getByRole("button",{name:"승인 대기만 보기"}).tap();
  await expect(page.getByText("test-center.other")).toBeVisible();
  await page.getByRole("main").getByRole("link",{name:"변경 이력"}).tap();
  await page.getByRole("button",{name:/기기 승인 연장/}).tap();
  const detail = page.getByRole("dialog",{name:"기기 승인 연장"});
  await expect(detail.getByText("기존 만료")).toBeVisible();
  await expect(detail.getByText(item.device_id)).toBeVisible();
  await fits(page);
  await detail.getByRole("button",{name:"닫기"}).tap();
  await expect(detail).toHaveCount(0);
});

test("모바일 신청 항목의 수집 규칙과 응답 형식이 설정 창 안에 놓인다", async ({page}) => {
  await login(page, false);
  await page.getByRole("button",{name:"메뉴 열기"}).tap();
  const menu = page.getByRole("dialog",{name:"전체 관리 메뉴"});
  await menu.getByRole("link",{name:"신청 관리",exact:true}).tap();
  await page.getByRole("button",{name:"신청 항목 설정",exact:true}).tap();
  const editor = page.locator("dialog[open] .questions");
  await expect(editor.locator(".q-rules select")).toHaveCount(2);
  await editor.getByRole("button",{name:"항목 추가",exact:true}).tap();
  await expect(editor.locator(".q-inputs select").last()).toBeVisible();
  for (const width of [320,375,390,768]) {
    await page.setViewportSize({width,height:740});
    await fits(page);
    await expect.poll(() => editor.evaluate(container => {
      const bounds = container.getBoundingClientRect();
      return [container,...container.querySelectorAll("fieldset,select,textarea,button,input")].every(el => {
        const rect = el.getBoundingClientRect();
        return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 &&
          el.scrollWidth <= el.clientWidth + 1;
      });
    })).toBe(true);
  }
});
