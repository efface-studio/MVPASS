import { readFile } from "node:fs/promises";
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
  // The same room may appear again in a cancelled booking. Enter must target the place.
  await expect(panel.getByRole("option",{name:/^댄스 연습실 장소 ·/})).toHaveAttribute("aria-selected","true");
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
  await expect(button(page,"사용 기능 필터")).toContainText("수동 출석");
  await trigger.click();
  await input.fill("통계");
  await panel.getByRole("group",{name:"메뉴"}).getByRole("option",{name:/기간별 통계/}).click();
  await expect(page).toHaveURL(/#dashboard\?view=trends/);
  await expect(button(page,"기간별 통계")).toHaveAttribute("aria-pressed","true");
});

test("띄어쓰기와 초성으로 하위 업무를 찾고 사용자 및 대여 설정을 직접 연다", async ({page}) => {
  const {trigger,input,panel}=await signIn(page,"organization");
  await trigger.click();
  await input.fill("ㅅㅇㅈ");
  await expect(panel.getByRole("group",{name:"메뉴",exact:true}).getByRole("option",{name:/사용자/})).toBeVisible();
  await input.fill("검증 연동");
  await panel.getByRole("group",{name:"사용자",exact:true}).getByRole("option",{name:/연동 검증/}).click();
  await expect(page.getByRole("dialog",{name:"연동 검증",exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await trigger.click();
  await input.fill("물품대여");
  await input.press("Enter");
  await expect(button(page,"물품 대여")).toHaveAttribute("aria-pressed","true");
  await trigger.click();
  await input.fill("대여 규칙");
  await panel.getByRole("option",{name:/물품별 대여·수령 설정/}).click();
  await expect(page.getByRole("dialog",{name:"물품별 대여·수령 설정"})).toBeVisible();
});

test("기관에 설정된 회원 아이디와 새 이름을 일반 기능명으로도 검색한다", async ({page})=>{
  const {trigger,input,panel}=await signIn(page,"center");
  await trigger.click();
  await input.fill("PARTNER");
  await expect(panel.getByRole("group",{name:"사용자",exact:true}).getByRole("option",{name:/윤동행/})).toBeVisible();
  await input.fill("행사 관리");
  await panel.getByRole("group",{name:"업무 바로가기"}).getByRole("option",{name:/관리/}).first().click();
  await expect(page.getByRole("group",{name:"신청 관리 구분"}).getByRole("button",{name:/관리/}).first())
    .toHaveAttribute("aria-pressed","true");
});

test("첫 다섯 건 다음의 결과를 확인하고 새 검색은 첫 페이지에서 시작한다",async ({page})=>{
  await page.setViewportSize({width:320,height:620});
  const {trigger,input,panel}=await signIn(page,"organization");
  await page.route(/\/admin\/search\?/,route=>{
    const params=new URL(route.request().url()).searchParams;
    if(params.get("q")!=="가상회원")return route.continue();
    const start=Number(params.get("offset"));
    const people=Array.from({length:7},(_,index)=>({
      id:"sample-"+index,name:"가상회원 "+(index+1),employee_no:"QA"+index,affiliation:"연습반",
    }));
    return route.fulfill({json:{people:people.slice(start,start+5),has_more:start+5<people.length}});
  });
  await trigger.click();
  await input.fill("가상회원");
  const matches=panel.getByRole("group",{name:"사용자",exact:true}).getByRole("option");
  await expect(matches).toHaveCount(5);
  await button(page,"다음 결과").click();
  await expect(matches).toHaveCount(2);
  await expect(matches.first()).toContainText("가상회원 6");
  await expect(input).toBeFocused();
  await expect(button(page,"다음 결과")).toBeDisabled();
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await button(page,"이전 결과").click();
  await expect(matches.first()).toContainText("가상회원 1");
  await button(page,"다음 결과").click();
  await expect(matches).toHaveCount(2);
  await input.fill("연동검증");
  await expect(matches.first()).toContainText("연동 검증");
  await expect(button(page,"이전 결과")).toHaveCount(0);
});

test("운영자 검색에서 기관 등록, 문의 상태, 기관 내부 검색을 연다",async ({page})=>{
  const {trigger,input,panel}=await signIn(page,"operator");
  await trigger.click();
  await input.fill("기관등록");
  await input.press("Enter");
  await expect(page).toHaveURL(/#new$/);
  await trigger.click();
  await input.fill("신규 문의");
  await input.press("Enter");
  await expect(page).toHaveURL(/#inquiries\?status=new$/);
  await trigger.click();
  await input.fill("얼굴 인식");
  await expect(panel.getByRole("group",{name:"사용 기능"}).getByRole("option").first()).toBeVisible();
  await input.fill("https://"+process.env.FP_TEST_ORGANIZATION+".mvpass.kr/admin");
  await panel.getByRole("option",{name:/안에서 검색/}).click();
  await expect(page).toHaveURL(/\?workspace=[\da-f-]+#dashboard$/);
  await expect(input).toBeFocused();
  await input.fill("연동검증");
  await expect(panel.getByRole("group",{name:"사용자",exact:true}).getByRole("option",{name:/연동 검증/})).toBeVisible();
});

test("초성으로 회원을 검색하고 사업장 범위를 바꿔도 검색어와 이동 대상이 유지된다",async({page})=>{
  const {trigger,input,panel}=await signIn(page,"center");
  await button(page,"사업장 범위").first().click();
  await page.getByRole("option",{name:"창작 지점"}).click();
  await trigger.click();
  await input.fill("ㅇㄷㅎ");
  await expect(panel.getByRole("status")).toContainText("검색 결과가 없습니다.");
  await button(page,"다른 사업장도 검색").click();
  await expect(input).toHaveValue("ㅇㄷㅎ");
  const row=panel.getByRole("group",{name:"사용자",exact:true}).getByRole("option",{name:/윤동행/});
  await expect(row).toContainText("본사");
  await row.click();
  await expect(page.getByRole("dialog",{name:"윤동행",exact:true})).toBeVisible();
});

test("모바일에서 명단 오류를 검토하고 정상 사용자만 등록한 뒤 기간·얼굴 필터와 감사 기록을 확인한다",async({page})=>{
  await page.setViewportSize({width:360,height:812});
  await signIn(page,"organization");
  await page.goto("/admin#people");
  await button(page,"일괄 등록").click();
  const modal=page.getByRole("dialog",{name:"사용자 일괄 등록"});
  const [file]=await Promise.all([page.waitForEvent("download"),button(page,"CSV 양식 받기").click()]);
  expect(file.suggestedFilename().normalize("NFC")).toContain(".csv");
  const unique="IMP"+Date.now();
  const header=(await readFile(await file.path(),"utf8")).trim();
  expect(header).toMatch(/^"사용자 번호","이름","소속"(,"필수 · 거주지")?$/);
  const location=header.includes("거주지")?",중구":"";
  const data=header+"\n"+unique+",연서진,명단검증"+location+"\n,누락,예시"+location+"\n";
  await modal.locator("input[type=file]").setInputFiles({name:"list.csv",mimeType:"text/csv",buffer:Buffer.from(data)});
  await modal.getByRole("button",{name:/^이용 종료/}).click();
  await button(page,"다음 달").click();
  await page.getByRole("button",{name:/^\d{4}-\d{2}-15 /}).click();
  await button(page,"적용").click();
  await button(page,"명단 미리보기").click();
  const review=page.getByRole("dialog",{name:"등록할 명단 확인"});
  await expect(review).toContainText("등록 가능 1명");
  await review.getByRole("checkbox").check();
  await expect(review).toContainText("필수");
  await expect(review).not.toContainText("연서진");
  expect(await review.locator(".fields").evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBeTruthy();
  await button(page,"1명 등록").click();
  await expect(review).not.toBeVisible();
  await page.getByLabel("사용자 검색",{exact:true}).fill("ㅇㅅㅈ");
  await button(page,"검색").click();
  await button(page,"얼굴 등록 상태").click();
  await page.getByRole("option",{name:"얼굴 미등록"}).click();
  await button(page,"이용 기간").click();
  await page.getByRole("option",{name:"기간 만료",exact:true}).click();
  await expect(page.getByText("조건에 맞는 사용자가 없습니다.")).toBeVisible();
  await button(page,"초기화").click();
  await expect(page.getByRole("row").filter({hasText:unique})).toContainText("이용 중지");
  for(const width of [320,768,1280,390]){
    await page.setViewportSize({width,height:815});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)).toBeLessThanOrEqual(1);
    const fits=await page.locator(".directory-filters button,.people-list .list-buttons button").evaluateAll(items=>items.every(el=>{
      const b=el.getBoundingClientRect();return b.left>=0&&b.right<=innerWidth+1;
    }));
    expect(fits,width+"px").toBeTruthy();
  }
  await page.goto("/admin#audit");
  await page.getByRole("searchbox",{name:"감사 기록 필터"}).fill("명단에서");
  const audit=page.getByRole("region",{name:"감사 기록 표"});
  await expect(audit).toContainText("명단에서 사용자 등록");
  await button(page,"명단에서 사용자 등록 상세 보기").first().click();
  await expect(button(page,"기록 ID 복사")).toBeVisible();
  await page.keyboard.press("Escape");
  for(const width of [320,768,1280]){
    await page.setViewportSize({width,height:815});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)).toBeLessThanOrEqual(1);
  }
});
