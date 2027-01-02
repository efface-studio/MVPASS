import { test, expect, type Page } from "@playwright/test";
import { expectExcel } from "./expectExcel";

async function openDesk(page: Page) {
  const id = process.env.FP_TEST_CONTROL_LOGIN;
  const password = process.env.FP_TEST_CONTROL_PASSWORD;
  if (!id?.startsWith("browser-") || !password || !process.env.FP_TEST_ORGANIZATION?.startsWith("qa-")) {
    throw new Error("격리된 운영자 브라우저 계정이 필요합니다.");
  }
  await page.setViewportSize({width:1490,height:920});
  await page.goto("/operator");
  await page.getByLabel("운영자 아이디").fill(id);
  await page.getByLabel("비밀번호", {exact:true}).fill(password);
  await page.getByRole("button", {name:"로그인",exact:true}).click();
  await expect(page.locator(".desk-companies .desk-pick").first()).toBeVisible();
}

test("기관 설정 요약은 상단과 사이드 메뉴 모두에서 업무 탭 아래에 고정된다", async ({page}) => {
  await openDesk(page);
  await page.getByRole("link",{name:"기관 정보 수정", exact:true}).click();
  const summary = page.locator(".op-review");
  await expect(summary).toBeVisible();
  const windows = page.getByRole("navigation",{name:"열린 업무"});
  for(const top of [false,true]) {
    if (top) await page.getByRole("button",{name:"상단 메뉴",exact:true}).click();
    await page.evaluate(()=>window.scrollTo(0,1100));
    await expect.poll(async()=>{
      const tabs = await windows.boundingBox();
      const panel = await summary.boundingBox();
      return tabs && panel && panel.y >= tabs.y+tabs.height && panel.y+panel.height <= (page.viewportSize()?.height ?? 0);
    }).toBe(true);
  }
  await page.getByRole("link",{name:"관리자·사업장",exact:true}).click();
  const settings=page.locator(".op-settings");
  await expect(settings.getByRole("heading",{name:/^사업장/})).toBeVisible();
  const tops = await settings.locator(":scope > section").evaluateAll(sections=>sections.slice(0,2).map(el=>el.getBoundingClientRect().top));
  expect(tops).toHaveLength(2);
  expect(tops[0]).toEqual(tops[1]);
});

test("홈의 선택선과 건수가 기관 상태·신규 필터에 따라 함께 바뀐다", async ({page}) => {
  await openDesk(page);
  const group = page.getByRole("group",{name:"기관 목록 필터"});
  for (const label of ["이용 중","일시 중지","최근 30일 신규","전체 기관"]) {
    const choice = group.getByRole("button",{name:new RegExp("^"+label)});
    const count = (await choice.locator("strong").innerText()).replace(/\D+$/,"");
    await choice.click();
    await expect(group.locator("[aria-pressed=true]")).toHaveCount(1);
    await expect(choice).toHaveAttribute("aria-pressed","true");
    await expect.poll(()=>choice.evaluate(node=>getComputedStyle(node,"::after").backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
    await expect(page.locator(".desk-companies .desk-grid-foot")).toContainText("조회 "+count+"건");
  }
  await page.locator(".desk-legend button").first().click();
  await expect(group.locator("[aria-pressed=true]")).toHaveCount(0);
  await expect(page.locator(".desk-legend [aria-pressed=true]")).toHaveCount(1);
  await page.getByRole("button",{name:"검색 조건 초기화"}).first().click();
  await expect(group.getByRole("button",{name:/전체 기관/})).toHaveAttribute("aria-pressed","true");
});

test("기관 정렬 순서와 선택한 항목만 내보내고 다른 검색에 선택을 넘기지 않는다", async ({page}) => {
  await openDesk(page);
  const list = page.locator(".desk-companies");
  const name = list.getByRole("columnheader",{name:/기관명/});
  await name.getByRole("button").click();
  await expect(name).toHaveAttribute("aria-sort","ascending");
  await name.getByRole("button").click();
  await expect(name).toHaveAttribute("aria-sort","descending");
  const selection = list.locator("tbody input[type=checkbox]");
  await selection.first().check();
  const header = list.getByRole("checkbox",{name:"현재 페이지 전체 선택"});
  await expect(header).toHaveJSProperty("indeterminate",true);
  await expect(header).toHaveCSS("background-color",await selection.first().evaluate(e=>getComputedStyle(e).backgroundColor));
  for (const checkbox of [selection.first(),header]) {
    await expect(checkbox).toHaveCSS("display","grid");
    await expect(checkbox).toHaveCSS("align-items","center");
    await expect(checkbox).toHaveCSS("justify-items","center");
    await expect.poll(()=>checkbox.evaluate(el=>getComputedStyle(el,"::after").content)).toBe('""');
  }
  await expect(list.getByRole("button",{name:/1개 선택 해제/})).toBeVisible();
  const [req] = await Promise.all([
    page.waitForRequest(req=>req.url().includes("/organizations?") && req.url().includes("excel=true")),
    expectExcel(page,"기관 목록 선택 항목")
  ]);
  const params = new URL(req.url()).searchParams;
  expect(params.getAll("picked")).toHaveLength(1);
  expect(params.get("sort")).toBe("name");
  expect(params.get("descending")).toBe("true");
  const search = list.getByRole("searchbox");
  await search.fill("does-not-exist-for-desk-test");
  await expect(list.getByText("조건에 맞는 기관이 없습니다.",{exact:false})).toBeVisible();
  await search.clear();
  await expect(selection.first()).not.toBeChecked();
  await expect(list.locator(".desk-clear")).toHaveCount(0);
});

test("키보드로 기관 상세와 집중 모드를 전환하고 좁아지면 같은 상세를 대화상자로 연다", async ({page}) => {
  await openDesk(page);
  const divider = page.getByRole("separator",{name:"상세 너비 조절"});
  await divider.press("Home");
  const min = await divider.getAttribute("aria-valuemin");
  await expect(divider).toHaveAttribute("aria-valuenow", String(min));
  await divider.press("ArrowLeft");
  await expect(divider).toHaveAttribute("aria-valuenow",String(Number(min)+12));
  const rows = page.locator(".desk-companies tbody tr");
  await rows.first().focus();
  if (await rows.count()>1) {
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toHaveAttribute("aria-selected","true");
    const title = await rows.nth(1).locator(".desk-pick strong").innerText();
    await expect(page.locator(".desk-inspect-body")).toContainText(title);
    await page.keyboard.press("ArrowUp");
    await expect(rows.first()).toHaveAttribute("aria-selected","true");
  }
  await page.keyboard.press("[");
  await expect(page.locator(".desk-inspect")).toHaveCount(0);
  await page.keyboard.press("]");
  await expect(page.locator(".desk-inspect")).toBeVisible();
  await page.getByRole("button",{name:"집중 모드"}).click();
  await expect(page.locator(".desk-shell")).toHaveAttribute("data-focused","true");
  await page.keyboard.press("Escape");
  await expect(page.locator(".desk-shell")).toHaveAttribute("data-focused","false");
  await page.setViewportSize({width:360,height:780});
  await expect(divider).toHaveCount(0);
  const first = rows.first().locator(".desk-pick");
  const title = await first.locator("strong").innerText();
  await first.click();
  const modal=page.getByRole("dialog",{name:"기관 상세"});
  await expect(modal).toContainText(title);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
});
