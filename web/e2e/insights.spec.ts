import { test, expect, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function signIn(page: Page, operator = false) {
  const organization = process.env.FP_TEST_ORGANIZATION;
  const username = operator ? process.env.FP_TEST_CONTROL_LOGIN : "owner";
  const password = operator ? process.env.FP_TEST_CONTROL_PASSWORD : process.env.FP_TEST_PASSWORD;
  if (!organization?.startsWith("qa-") || !username || !password || (operator && !username.startsWith("browser-"))) {
    throw new Error("격리된 브라우저 테스트 계정이 필요합니다.");
  }
  await page.goto(operator ? "/operator" : "/admin");
  if (!operator) await page.getByLabel("조직 코드").fill(organization);
  await page.getByLabel(operator ? "운영자 아이디" : "계정", { exact: true }).fill(username);
  await page.getByLabel("비밀번호").fill(password);
  await button(page, "로그인").click();
  await expect(button(page, "기간별 통계")).toBeVisible();
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("한 건의 출석도 정수 눈금으로 표시하고 모바일에서 시간 선택과 표 전환을 지원한다", async ({page}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 700 });
  let ready!: () => void;
  const gate = new Promise<void>(resolve => { ready = resolve; });
  await page.route(/\/v1\/admin\/dashboard(?:\?|$)/, async route => {
    await gate;
    const response = await route.fetch();
    const json = { ...await response.json(), attendance: 1, redeemed: 0, visit_hours: [{ hour: 14, attendance: 1, redeemed: 0 }] };
    await route.fulfill({ response, json });
  });
  await signIn(page);
  const waiting = page.locator('.mp-skeleton[data-shape="dashboard"]');
  await expect(waiting).toHaveAccessibleName("불러오는 중");
  await expect(waiting.locator(".sk-body")).toHaveCSS("animation-name", "none");
  await fits(page);
  ready();
  const chart = page.getByRole("region", { name: "시간대별 이용 현황", exact: true });
  await expect(chart.locator(".usage-rules i")).toHaveText(["0", "1"]);
  await expect(chart.locator(".usage-peak")).toHaveText("1");
  const cells = chart.locator(".usage-hits button");
  await expect(cells).toHaveCount(24);
  await cells.nth(14).focus();
  await expect(chart.locator(".usage-tip")).toContainText("14:00");
  await page.keyboard.press("ArrowRight");
  await expect(cells.nth(15)).toBeFocused();
  await page.keyboard.press("End");
  await expect(cells.last()).toBeFocused();
  await fits(page);
  await page.keyboard.press("Home");
  await expect(cells.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(chart.locator(".usage-tip")).toHaveCount(0);
  const attendance = chart.locator(".usage-series button").first();
  await attendance.click();
  await expect(chart.locator(".usage-none")).toBeVisible();
  await attendance.click();
  await button(page, "표로 보기").click();
  await expect(chart.locator("tbody tr")).toHaveCount(24);
  await expect(chart.locator("tbody tr").nth(14).locator("td")).toHaveText(["1건", "0건", "1건"]);
  await fits(page);
});

for (const operator of [false, true]) {
  test((operator ? "운영자" : "기관 관리자") + " 홈에서 기간을 바꿔도 선택한 통계가 유지된다", async ({page}) => {
    test.skip(operator && !process.env.FP_TEST_CONTROL_LOGIN, "운영 DB와 분리된 테스트 계정이 필요합니다.");
    let ready!: () => void;
    const gate = new Promise<void>(resolve => { ready = resolve; });
    await page.route(/\/(overview|dashboard)\/trends\?/, async route => {
      await gate;
      await route.continue();
    });
    await signIn(page, operator);
    await button(page, "기간별 통계").click();
    await expect(page.locator('.mp-skeleton[data-shape="report"]')).toBeVisible();
    const period = page.getByRole("group", {name:"조회 기간"});
    const start = await period.boundingBox();
    ready();
    const items = page.getByRole("group", { name: "일별 추이 항목" });
    await expect(items).toBeVisible();
    await expect.poll(()=>period.boundingBox()).toEqual(start);
    const pick = items.getByRole("button", { name: operator ? /^도입 문의/ : /^예약 이용/ });
    await pick.click();
    const graph = page.locator(".usage-graph");
    for (const [days, width] of [[7, 1360], [14, 820], [30, 320]] as const) {
      await page.setViewportSize({ width, height: 800 });
      if (days !== 7) await button(page, days + "일").click();
      await expect(pick).toHaveAttribute("aria-pressed", "true");
      await expect(graph.getByRole("heading")).toHaveText(operator ? "도입 문의 일별 추이" : "예약 이용 일별 추이");
      await button(page, "표로 보기").click();
      await expect(graph.locator("tbody tr")).toHaveCount(days);
      await expect(page.locator(".period-note")).toContainText("비교 기간");
      await fits(page);
      await button(page, "그래프").click();
    }
    await button(page, operator ? "운영 현황" : "오늘 현황").click();
    await expect(page.locator(".period-insights")).toHaveCount(0);
  });
}

for (const operator of [false, true]) {
  test((operator ? "운영자" : "기관 관리자") + " 지표와 집계 기준을 전환해도 통계 탭의 위치가 유지된다", async ({page}) => {
    test.skip(operator && !process.env.FP_TEST_CONTROL_LOGIN, "격리된 운영자 계정이 필요합니다.");
    await signIn(page, operator);
    await button(page, "기간별 통계").click();
    const section = page.locator(".period-insights");
    const metrics = section.locator(".insight-totals button");
    await expect(metrics.first()).toBeVisible();
    await page.evaluate(()=>document.fonts.ready);
    const positions = () => section.locator("header button, .insight-totals button, .trend-facts > div, .trend-tools button")
      .evaluateAll(nodes=>nodes.map(el=>{
        const {left, top, width} = el.getBoundingClientRect();
        return [left + scrollX, Math.round(top + scrollY), width];
      }));
    // 좁은 사이드바, 넓은 사이드바, 빈 집계 및 최다 시간이 있는 집계를 같은 폭에서 비교한다.
    for (const width of [880,761,760,654,540,296]) {
      await section.evaluate((el,w)=>{el.style.width = w+"px";},width);
      const initial = await positions();
      await metrics.nth(1).click();
      await button(page,"시간대별").click();
      expect(await positions()).toEqual(initial);
      await metrics.first().click();
      await button(page,"일별").click();
      expect(await positions()).toEqual(initial);
      expect(await section.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
    }
  });

  test((operator ? "운영자" : "기관 관리자") + " 홈의 기간 비교와 요일·시간대 집계는 원본 합계를 유지한다", async ({ page }) => {
    test.skip(operator && !process.env.FP_TEST_CONTROL_LOGIN, "격리된 운영자 계정이 필요합니다.");
    await signIn(page, operator);
    const brief = page.getByRole("region",{name:operator ? "상담 및 승인 현황" : "오늘 이용 요약"});
    await expect(brief).toBeVisible();
    if (operator) {
      await brief.getByRole("link", {name:/신규 문의/}).click();
      await expect(page).toHaveURL(/#inquiries\?status=new$/);
      await expect(page.getByRole("button", {name:/^신규/}).first()).toHaveAttribute("aria-pressed", "true");
      await page.goBack();
    } else {
      await expect(brief).toContainText("실이용자");
      await expect(brief).toContainText("시작 후 미입장");
    }
    await button(page, "기간별 통계").click();
    const chart = page.locator(".usage-graph");
    const amount = chart.locator(".usage-compare > span b");
    await expect(amount).toBeVisible();
    const total = await amount.innerText();
    await expect(chart.locator(".usage-prior-line")).toHaveCount(1);
    if (!operator) await expect(page.getByRole("region", { name:"사업장별 실적 비교" })).toContainText("본사");
    else await expect(page.getByRole("heading", { name:"신규 기관 이용 상태" })).toBeVisible();
    for (const [axis, count] of [["요일별", 7], ["시간대별",24], ["일별",7]] as const) {
      await page.setViewportSize({width:320, height:760});
      await button(page,axis).click();
      await expect(amount).toHaveText(total);
      await expect(chart.locator(".usage-hits button")).toHaveCount(count);
      await button(page,"표로 보기").click();
      await expect(chart.locator("tbody tr")).toHaveCount(count);
      await expect(chart.locator("th[scope=col]")).toHaveCount(3);
      const sum = await chart.locator("tbody tr td:first-of-type").evaluateAll(
        cells => cells.reduce((sum, e) => sum + Number(e.textContent?.replace(/\D/g, "")), 0),
      );
      expect(sum).toBe(Number(total.replace(/\D/g, "")));
      await button(page,"직전 기간 비교").press("Space");
      await expect(chart.locator("th[scope=col]")).toHaveCount(2);
      await expect(amount).toHaveText(total);
      await fits(page);
      await button(page,"그래프").click();
    }
  });
}

for(const operator of [false,true]){
  test((operator?"운영자":"기관 관리자")+" 월별 통계에서 원본 조회 뒤 복귀하고 비교 조건대로 Excel을 받는다", async({page})=>{
    await page.setViewportSize({width:1280,height:860});
    await signIn(page,operator);
    await button(page,"기간별 통계").click();
    const section=page.getByRole("region",{name:"기간별 통계",exact:true});
    const graph=section.locator(".usage-graph");
    const excel=button(page,"Excel");
    await expect(excel).toBeEnabled();
    const open=graph.locator('.usage-hits button[aria-haspopup="dialog"]').last();
    const modal=page.getByRole("dialog",{name:"집계 원본"});
    await expect(open).toBeVisible();
    const count=(await open.getAttribute("aria-label"))?.match(/([\d,]+)(?:건|곳)/)?.[1];
    expect(count).toBeTruthy();
    await open.focus();
    await page.keyboard.press("Enter");
    await expect(modal.getByRole("status")).toContainText("총 "+count+"건");
    await page.goBack();
    await expect(modal).toHaveCount(0);
    await expect(button(page,"기간별 통계")).toHaveAttribute("aria-pressed","true");
    await expect(open).toBeFocused();
    const entry=operator?section.locator(".insight-breakdown .insight-link").first():section.locator(".sites-comparison .insight-link").first();
    await entry.click();
    await expect(modal.getByRole("status")).toContainText(/총 [\d,]+건/);
    await modal.getByRole("button",{name:"통계로 돌아가기"}).click();
    await expect(modal).toHaveCount(0);
    await button(page,"이번 달").click();
    await expect(section.locator(":scope > header")).toContainText("까지 집계");
    await button(page,"지난달").click();
    await expect(section.locator(":scope > header")).toContainText("하루 전체");
    await button(page,"기간 설정").click();
    const editor=page.getByRole("dialog",{name:"조회 기간과 비교 기준"});
    await editor.getByRole("button",{name:"비교 기준",exact:true}).click();
    await page.getByRole("option",{name:"비교 시작일 지정"}).click();
    await editor.getByRole("button",{name:/^비교 시작일 ·/}).click();
    await button(page,"이전 달").click();
    await page.locator('.calendar-days button:not([data-outside])[aria-label*="-01 "]').click();
    await editor.getByRole("button",{name:"통계 보기"}).click();
    await expect(editor).toHaveCount(0);
    await expect(button(page,"지정 기간 비교")).toBeVisible();
    await button(page,"시간대별").click();
    for(const width of [1440,980,768,540,390,320]){
      await page.setViewportSize({width,height:800});
      await fits(page);
      expect(await section.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
      expect(await section.locator(":scope > header button").evaluateAll(buttons=>buttons.every(el=>{
        const rect=el.getBoundingClientRect();return rect.left>=-1&&rect.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1;
      })),String(width)).toBe(true);
    }
    const [file,resp]=await Promise.all([
      page.waitForEvent("download"),
      page.waitForResponse(r=>r.url().includes("/trends?")&&r.url().includes("excel=true")),
      excel.click(),
    ]);
    const params=new URL(resp.url()).searchParams;
    expect(params.get("axis")).toBe("hour");
    for(const k of ["start","end","compare","snapshot","metric"])expect(params.has(k)).toBeTruthy();
    expect(file.suggestedFilename().normalize("NFC")).toContain((operator?"운영":"기관")+"통계-"+params.get("start"));
    expect(await file.failure()).toBeNull();
  });
}
