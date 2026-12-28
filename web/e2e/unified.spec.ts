import { test, expect, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function signIn(page: Page, scope: "organization" | "operator" | "center") {
  const operator = scope === "operator";
  const org = scope === "center" ? process.env.FP_TEST_CENTER : process.env.FP_TEST_ORGANIZATION;
  const username = operator ? process.env.FP_TEST_CONTROL_LOGIN : "owner";
  const password = operator ? process.env.FP_TEST_CONTROL_PASSWORD :
    scope === "center" ? process.env.FP_TEST_CENTER_ADMIN : process.env.FP_TEST_PASSWORD;
  test.skip(operator && !username, "운영자 테스트 계정 필요");
  if (!org?.startsWith("qa-") || !password || !username || (operator && !username.startsWith("browser-"))) {
    throw Error("격리된 브라우저 테스트 환경이 필요합니다.");
  }
  await page.goto(operator ? "/operator" : "/admin");
  if (!operator) await page.getByLabel("조직 코드").fill(org);
  await page.getByLabel(operator ? "운영자 아이디" : "계정", {exact:true}).fill(username);
  await page.getByLabel("비밀번호").fill(password);
  await button(page, "로그인").click();
  const trigger = button(page, "통합 검색 열기");
  await expect(trigger).toBeVisible();
  return { trigger, input: page.getByRole("combobox", {name:"통합 검색어"}), panel: page.getByRole("dialog",{name:"통합 검색",exact:true}) };
}

test("관리자 검색에서 메뉴 단축키, 단말 상세, 빈 검색과 오류 후 복구", async ({page}) => {
  const {trigger, input, panel} = await signIn(page, "organization");
  await trigger.press("Enter");
  await expect(input).toBeFocused();
  const before = await input.getAttribute("aria-activedescendant");
  await input.press("ArrowDown");
  expect(await input.getAttribute("aria-activedescendant")).not.toBe(before);
  await input.press("Escape");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("/");
  await input.fill("연동");
  await expect(panel.getByRole("option",{name:/연동 단말/})).toBeVisible();
  await expect(panel.getByRole("group",{name:"사용자",exact:true}).getByRole("option",{name:/연동 검증/})).toBeVisible();
  await panel.getByRole("option",{name:/연동 단말/}).click();
  await expect(page.getByRole("dialog",{name:"연동 단말",exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await trigger.click();
  await input.fill("등록된자료없음1234");
  await expect(panel.getByRole("status")).toHaveText("검색 결과가 없습니다.");
  await page.route(/\/admin\/search\?/, route=>route.fulfill({status:503,json:{detail:"검색 오류"}}),{times:1});
  await input.fill("연동 검증 ");
  await expect(button(page,"다시 검색")).toBeVisible();
  await button(page,"다시 검색").click();
  await expect(panel.getByRole("group",{name:"사용자",exact:true}).getByRole("option",{name:/연동 검증/})).toBeVisible();
  await button(page,"검색어 지우기").click();
  await input.fill("사업장");
  await input.press("Enter");
  await expect(page.getByRole("heading",{name:"사업장",exact:true})).toBeVisible();
});

test("320px 화면에서는 최신 응답만 노출하고 선택한 장소로 이동", async ({page}) => {
  await page.setViewportSize({width:320,height:620});
  const {trigger, input, panel}=await signIn(page,"center");
  let aborted=false;
  await page.route(/\/admin\/search\?/, async route=>{
    if(new URL(route.request().url()).searchParams.get("q")==="음악실"){
      await new Promise(r=>setTimeout(r,500));
      aborted=true;
    }
    await route.continue();
  });
  await trigger.click();
  await input.fill("음악실");
  await page.waitForRequest(r=>new URL(r.url()).searchParams.get("q")==="음악실");
  await input.fill("댄스");
  await expect(panel.getByRole("option",{name:/댄스 연습실/})).toBeVisible();
  await expect.poll(()=>aborted).toBeTruthy();
  await expect(panel.getByText("음악실")).toHaveCount(0);
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth)).toBe(true);
  await input.press("Enter");
  await expect(page.getByLabel("장소·물품 검색")).toHaveValue("댄스 연습실");
  await expect(page.getByRole("row").filter({hasText:"댄스 연습실"})).toBeVisible();
});

test("운영자 통합 검색에서는 기관 자료와 기능별 기관 목록에 접근", async ({page}) => {
  const {trigger,input,panel}=await signIn(page,"operator");
  await trigger.click();
  await input.fill("연동 검증");
  await expect(panel.getByRole("status")).toHaveText("검색 결과가 없습니다.");
  await input.fill("서비스 운영");
  await expect(panel.getByRole("group",{name:"메뉴",exact:true}).getByRole("option",{name:/운영 현황/})).toBeVisible();
  await input.fill("기기 승인");
  await panel.getByRole("option",{name:/기기 승인/}).first().click();
  await expect(page).toHaveURL(/#approvals$/);
  await trigger.click();
  await input.fill("manual");
  await panel.getByRole("group",{name:"사용 기능"}).getByRole("option").first().click();
  await expect(page).toHaveURL(/#list\?feature=manual/);
  await expect(page.getByLabel("사용 기능 필터")).toHaveValue("manual");
  await trigger.click();
  await input.fill("통계");
  await panel.getByRole("group",{name:"메뉴"}).getByRole("option",{name:/기간별 통계/}).click();
  await expect(page).toHaveURL(/#dashboard\?view=trends/);
  await expect(button(page,"기간별 통계")).toHaveAttribute("aria-pressed","true");
});
