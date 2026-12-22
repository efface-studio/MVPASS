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
  await page.getByRole("navigation").getByRole("link",{name:"가격 안내"}).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.getByRole("heading",{level:1})).toHaveText("서비스 구매와 유지보수");
  await expect(page.getByRole("navigation").getByRole("link",{name:"가격 안내"})).toHaveAttribute("aria-current","page");
  const matrix=page.getByRole("table",{name:"등급별 구매 비용 및 기능 비교"});
  await expect(matrix.getByRole("columnheader")).toHaveCount(4);
  await expect(page.locator(".mp-plan-key small")).toHaveText("예시 금액 · 부가세(VAT) 별도");
  await expect(page.locator("#pricing")).not.toContainText("부가세 포함 여부");
  await expect(matrix.locator(".mp-feature")).toHaveCount(32);
  await expect(matrix.getByRole("row").filter({hasText:"일시 구매"}).getByRole("cell")).toHaveText(["3,500,000원","7,000,000원","10,000,000원"]);
  await expect(matrix.getByRole("row").filter({hasText:"유지보수 1년 약정"}).getByRole("cell")).toHaveText(["125,000원/월","250,000원/월","275,000원/월"]);
  await expect(matrix.getByRole("row").filter({hasText:"유지보수 3년 약정"}).getByRole("cell")).toHaveText(["75,000원/월","200,000원/월","225,000원/월"]);
  const option=page.getByRole("complementary",{name:"기관 홈페이지 제작 선택 상품"});
  await expect(option).toContainText("월 175,000원");
  await expect(option).toContainText("월 150,000원");
  await expect(option).toContainText("연 180만 원");
  await expect(option).toContainText("프로그램 안내·신청");
  await expect(option.getByRole("link",{name:"홈페이지 제작 문의"})).toHaveAttribute("href",/^mailto:contact@efface\.dev/);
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
  await expect(page.locator("#pricing")).toContainText("개인정보를 지운 빈 양식을 보내 주세요");
  await expect(page.locator("#pricing")).toContainText("베이직은 PDF, 스탠다드와 기관·단체·센터는 Excel과 PDF");
  const inquiry=await page.getByRole("link",{name:"양식 맞춤 제작 문의"}).getAttribute("href");
  expect(decodeURIComponent(inquiry??"")).toContain("개인정보를 지운 빈 양식");
  await expect(page.locator("#pricing tfoot a").first()).toHaveAttribute("href",/^mailto:contact@efface\.dev/);
});

test("가격 안내는 모바일에서도 별도 주소로 열리고 홈의 지정한 메뉴로 돌아간다",async ({page})=>{
  await page.setViewportSize({width:375,height:812});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/home");
  await page.getByRole("button",{name:"메뉴 열기"}).click();
  await page.getByRole("navigation").getByRole("link",{name:"가격 안내"}).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.locator("main #pricing")).toBeVisible();
  await expect(page.locator("[data-pin]")).toHaveCount(0);
  await page.getByRole("button",{name:"메뉴 열기"}).click();
  await page.getByRole("navigation").getByRole("link",{name:"자주 묻는 질문"}).click();
  await expect(page).toHaveURL(/\/home#faq$/);
  await expect(page.locator("#faq")).toBeInViewport();
  await expect(page.getByRole("table",{name:"등급별 구매 비용 및 기능 비교"})).toHaveCount(0);
});
