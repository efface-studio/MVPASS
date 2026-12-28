import { expect, test } from "@playwright/test";

test("얼굴 등록과 인증은 마지막 등급에만 포함하고 미포함 항목은 X로 구분한다", async ({page}) => {
  await page.goto("/pricing");
  const matrix = page.getByRole("table", { name: "등급별 구매 비용 및 기능 비교" });
  const rows = matrix.locator(".mp-feature").filter({hasText: "얼굴"});
  await expect(rows.getByRole("rowheader")).toHaveText([
    "키오스크 얼굴 등록", "얼굴인식 출석 인증", "얼굴인식 예약 이용 인증",
    "얼굴인식 후 이름·소속 표시", "등록한 얼굴 정보의 기기 간 동기화", "오프라인 얼굴인식 출석 기록 동기화",
  ]);
  for (const row of await rows.all()) {
    await expect(row.getByRole("cell")).toHaveText(["미포함", "미포함", "포함"]);
    await expect(row.locator(".lucide-x")).toHaveCount(2);
    await expect(row.locator(".lucide-check")).toHaveCount(1);
  }
  await expect(page.locator(".mp-plan-key .lucide-x")).toBeVisible();
  await expect(matrix.locator(".lucide-minus")).toHaveCount(0);
  const qr = matrix.getByRole("row").filter({hasText:"QR 출석"});
  await expect(qr.getByRole("cell")).toHaveText(["포함", "포함", "포함"]);
  const manual = matrix.getByRole("row").filter({hasText:"담당자 수동 출석 처리"});
  await expect(manual.getByRole("cell")).toHaveText(["포함", "포함", "포함"]);
  await expect(page.locator("#pricing")).toContainText("기관·단체·센터 등급에서만");
});

test("구매 비용과 유지보수비를 구분하고 화면 크기가 바뀌어도 등급별 제목을 고정한다", async ({page}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/home");
  await expect(page.locator("#pricing,.mp-plans,.mp-website")).toHaveCount(0);
  await expect(page.getByRole("contentinfo").getByRole("link",{name:"가격 안내"})).toHaveAttribute("href","/pricing");
  await page.locator("#site-menu").getByRole("link",{name:"가격 안내"}).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.getByRole("heading",{level:1})).toHaveText("가격 안내");
  await expect(page.locator("#site-menu").getByRole("link",{name:"가격 안내"})).toHaveAttribute("aria-current","page");
  const matrix=page.getByRole("table",{name:"등급별 구매 비용 및 기능 비교"});
  await expect(matrix.getByRole("columnheader")).toHaveCount(4);
  await expect(page.locator(".mp-plan-key small")).toHaveText("예시 금액 · 부가세(VAT) 별도");
  await expect(page.locator("#pricing")).not.toContainText("부가세 포함 여부");
  await expect(matrix.locator(".mp-feature")).toHaveCount(40);
  await expect(matrix.getByRole("row").filter({hasText:"키오스크 회원 로그인·출석"}).getByRole("cell")).toHaveText(["포함","포함","포함"]);
  for (const feature of ["회원·비회원 입퇴장","대기 순번 자동 배정","빈 장소 현장 즉시 이용","예약 규칙 점검","미수령 만료"]) {
    await expect(matrix.getByRole("row").filter({hasText:feature}).getByRole("cell")).toHaveText(["미포함","포함","포함"]);
  }
  await expect(matrix.getByRole("row").filter({hasText:"일시 구매"}).getByRole("cell")).toHaveText(["3,500,000원","7,000,000원","10,000,000원"]);
  const care=matrix.locator(".mp-care");
  await expect(care.getByRole("rowheader")).toContainText("서버비 별도");
  await expect(care.getByRole("rowheader")).toContainText("1년·3년 약정");
  await expect(care.getByRole("cell")).toHaveText(["100,000원/월","100,000원/월","100,000원/월"]);
  const option=page.getByRole("complementary",{name:"기관 홈페이지 제작 선택 상품"});
  await expect(option).toContainText("월 175,000원");
  await expect(option).toContainText("월 150,000원");
  await expect(option).toContainText("연 180만 원");
  await expect(option).toContainText("프로그램 안내·신청");
  await expect(option.getByRole("link",{name:"홈페이지 제작 문의"})).toHaveAttribute("href","/contact?topic=website");
  for (const n of [12,36]) {
    const cells=matrix.getByRole("row").filter({hasText:n===12?"1년 분납":"3년 분납"}).getByRole("cell");
    await expect(cells).toHaveCount(3);
    await expect(cells.nth(1)).toContainText(n===12?"598,000원/월총 7,176,000원":"210,000원/월총 7,560,000원");
    for(const cell of await cells.allTextContents()) {
      const [monthly,total]=cell.match(/[0-9,]+/g)?.map(value=>Number(value.replaceAll(",",""))) ?? [];
      expect((monthly??0)*n).toBe(total);
    }
  }
  const row=matrix.getByRole("row").filter({hasText:"온라인·현장 대관 신청"});
  await expect(row.getByRole("cell")).toHaveText(["미포함","포함","포함"]);
  await expect(matrix.getByRole("row").filter({hasText:"지정 서식 Excel 출력 기능"}).getByRole("cell")).toHaveText(["미포함","맞춤 제작","맞춤 제작"]);
  await expect(matrix.getByRole("row").filter({hasText:"지정 서식 PDF 출력 기능"}).getByRole("cell")).toHaveText(["맞춤 제작","맞춤 제작","맞춤 제작"]);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320,390,681,768,1024,1280,1360,1680]) {
    await page.setViewportSize({width,height:810});
    await expect(page.locator(".mp-plan-key small")).toBeVisible();
    expect(await matrix.evaluate(node=>node.getBoundingClientRect().right<=innerWidth)).toBe(true);
    expect(await matrix.locator(".mp-costs td").evaluateAll(cells =>
      cells.every(cell => cell.scrollWidth <= cell.clientWidth + 1)
    )).toBe(true);
    await matrix.evaluate(node=>window.scrollTo({top:node.getBoundingClientRect().top+window.scrollY+700,behavior:"instant"}));
    await expect.poll(()=>page.evaluate(()=>{
      const height=document.querySelector(".mp-header")!.getBoundingClientRect().height;
      const top=document.querySelector(".mp-plans thead")!.getBoundingClientRect().top;
      const cover=document.querySelector(".mp-reading-edge")!.getBoundingClientRect();
      return cover.top===0 && Math.abs(cover.bottom-height)<1 && Math.abs(top-height)<1;
    })).toBe(true);
  }
  await expect(page.locator("#pricing")).toContainText("서버 관리와 정기 점검");
  await expect(page.locator("#pricing")).toContainText("예시 금액");
  await expect(page.locator("#pricing")).toContainText("개인정보를 지운 빈 양식");
  await expect(page.locator("#pricing")).toContainText("베이직은 PDF, 스탠다드와 기관·단체·센터는 Excel과 PDF");
  const inquiry=await page.getByRole("link",{name:"양식 맞춤 제작 문의"}).getAttribute("href");
  expect(inquiry).toEqual("/contact?topic=reports");
  await expect(page.locator("#pricing tfoot a").first()).toHaveAttribute("href","/contact?plan=basic");
});

test("가격 안내는 모바일에서도 별도 주소로 열리고 홈의 지정한 메뉴로 돌아간다",async ({page})=>{
  await page.setViewportSize({width:375,height:812});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/home");
  await page.getByRole("button",{name:"메뉴 열기"}).click();
  await page.locator("#site-menu").getByRole("link",{name:"가격 안내"}).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.locator("main #pricing")).toBeVisible();
  await expect(page.locator("[data-pin]")).toHaveCount(0);
  await page.getByRole("button",{name:"메뉴 열기"}).click();
  await page.locator("#site-menu").getByRole("link",{name:"자주 묻는 질문"}).click();
  await expect(page).toHaveURL(/\/home#faq$/);
  await expect(page.locator("#faq")).toBeInViewport();
  await expect(page.getByRole("table",{name:"등급별 구매 비용 및 기능 비교"})).toHaveCount(0);
});

test("필요 기능과 유지보수 기간을 바꾸면 추천 등급과 일시 구매·분납 금액이 함께 바뀐다",async ({page})=>{
  await page.goto("/pricing");
  const estimate=page.locator("#estimate");
  const result=estimate.getByRole("region",{name:"예상 비용 결과"});
  await estimate.locator("summary").focus();
  await page.keyboard.press("Enter");
  const totals=result.locator(".mp-estimate-total dd");
  await expect(result.getByRole("heading")).toHaveText("베이직");
  await expect(totals).toHaveText(["4,700,000원","4,788,000원"]);
  await estimate.getByLabel("장소 대관").check();
  await expect(result.getByRole("heading")).toHaveText("스탠다드");
  await expect(totals).toHaveText(["8,200,000원","8,376,000원"]);
  await estimate.getByLabel("기관 홈페이지 추가").check();
  await expect(totals).toHaveText(["10,300,000원","10,476,000원"]);
  await estimate.getByRole("radio",{name:"3년"}).check();
  await expect(totals).toHaveText(["16,000,000원","16,560,000원"]);
  await expect(result).toContainText("매월 460,000원씩 36개월");
  await estimate.getByLabel("얼굴 등록·인증").check();
  await expect(result.getByRole("heading")).toHaveText("기관·단체·센터");
  await expect(totals).toHaveText(["19,000,000원","19,800,000원"]);
  await expect(result).toContainText("부가세(VAT)와 서버비는 별도");
  const href=await result.getByRole("link",{name:"선택한 조건으로 문의"}).getAttribute("href");
  expect(href).toEqual("/contact?plan=institution&months=36&topic=rooms&topic=face&topic=website");
  for(const input of await estimate.getByRole("checkbox").all())await input.check();
  for(const width of [320,375,390,680,768,1101,1280,1640]){
    await page.setViewportSize({width,height:820});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
    expect(await estimate.locator("dd,dt,label").evaluateAll(nodes=>nodes.every(node=>node.scrollWidth<=node.clientWidth+1))).toBeTruthy();
  }
  await estimate.getByLabel("얼굴 등록·인증").uncheck();
  await expect(result.getByRole("heading")).toHaveText("스탠다드");
  for(const input of await estimate.getByRole("checkbox").all())await input.uncheck();
  await expect(totals).toHaveText(["7,100,000원","7,380,000원"]);
});

test("가이드에서 규칙 점검과 단체 입장, 반납 지연을 안내한다",async ({page})=>{
  await page.setViewportSize({width:360,height:780});
  await page.goto("/guide");
  await expect(page.locator("#check-in")).toContainText("회원 로그인");
  await page.getByRole("link",{name:"대관·대여 규칙 점검"}).click();
  await expect(page.locator("#booking h2")).toBeInViewport();
  await expect(page.locator("#booking")).toContainText("저장 전 점검");
  await expect(page.locator("#booking")).toContainText("다음 가능 시간 찾기");
  await page.getByRole("link",{name:"입장과 반납 처리"}).click();
  await expect(page.locator("#desk h2")).toBeInViewport();
  await expect(page.locator("#desk")).toContainText("반납 지연");
});

test("분납 기간을 바꾸면 월 요금과 총액, 예상 비용과 도입 문의에 같은 기간이 적용된다", async ({ page }) => {
  await page.goto("/pricing");
  const offers = page.locator(".mp-offer");
  const amount = offers.locator(".mp-offer-amount");
  await expect(offers).toHaveCount(3);
  await expect(amount.locator("strong")).toHaveText(["3,500,000", "7,000,000", "10,000,000"]);
  await page.getByRole("radio", {name: "일시 구매"}).focus();
  await page.keyboard.press("ArrowRight");
  await expect(amount.locator("strong")).toHaveText(["299,000", "598,000", "855,000"]);
  await expect(amount.locator("small")).toHaveText(["12개월 총 3,588,000원", "12개월 총 7,176,000원", "12개월 총 10,260,000원"]);
  await page.getByRole("radio", {name: "3년 분납"}).check();
  await expect(amount.locator("strong")).toHaveText(["105,000", "210,000", "300,000"]);
  await expect(amount.locator("small")).toHaveText(["36개월 총 3,780,000원", "36개월 총 7,560,000원", "36개월 총 10,800,000원"]);
  await page.locator("#estimate summary").click();
  await expect(page.locator("#estimate").getByRole("radio", {name:"3년"})).toBeChecked();
  await page.locator("#estimate").getByRole("radio", {name:"1년"}).check();
  await expect(page.getByRole("radio", {name:"1년 분납"})).toBeChecked();
  await offers.nth(1).getByRole("link").click();
  await expect(page.locator('[name="plan"]')).toHaveValue("standard");
  await expect(page.locator('[name="months"]')).toHaveValue("12");
});

test("차이가 있는 기능만 표시했다가 40개 항목 전체로 되돌린다", async ({ page }) => {
  await page.goto("/pricing");
  const filter = page.getByLabel("차이가 있는 기능만 보기");
  await expect(filter).toBeVisible();
  await filter.check();
  const rows = page.locator(".mp-feature:visible");
  const count = await rows.count();
  expect(count).toBeGreaterThan(10);
  expect(count).toBeLessThan(40);
  expect(await rows.evaluateAll(items => items.every(item =>
    new Set([...item.querySelectorAll("td")].map(cell => cell.textContent)).size > 1
  ))).toBe(true);
  await expect(rows.filter({hasText: "얼굴인식 출석 인증"})).toHaveCount(1);
  await filter.uncheck();
  await expect(rows).toHaveCount(40);
});

test("다국어 요금제는 작은 화면에서 가로 스크롤 없이 읽고 문의할 수 있다", async ({page}) => {
  for (const lang of ["", "/en", "/ja", "/zh"]) {
    await page.goto(lang + "/pricing");
    await page.evaluate(() => document.fonts.ready);
    const billing = page.locator(".mp-billing input");
    for (const idx of [0,2]) {
      await billing.nth(idx).check();
      for (const width of [320, 390, 420, 768, 810, 1040, 1280]) {
        await page.setViewportSize({width, height: 805});
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await page.locator(".mp-offer-amount, .mp-billing label, .mp-offer h2").evaluateAll(
          els=>els.every(el=>el.scrollWidth<=el.clientWidth+1))).toBe(true);
      }
      await expect(page.locator(".mp-offer a").last()).toHaveAttribute("href",lang+"/contact?plan=institution"+(idx?"&months=36":""));
    }
    expect(await page.locator(".mp-offer img").evaluateAll(images =>
      images.length===3 && images.every(im=>im instanceof HTMLImageElement && im.naturalWidth>0)
    )).toBe(true);
  }
});
