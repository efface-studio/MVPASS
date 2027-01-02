import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";

const exact=(name:string)=>({name,exact:true});
const button=(page: Page | Locator, name:string)=>page.getByRole("button",exact(name));
const link=(page: Page | Locator, name:string)=>page.getByRole("link",exact(name));
const operator=process.env.FP_TEST_CONTROL_LOGIN;
const password=process.env.FP_TEST_CONTROL_PASSWORD;
const organization=process.env.FP_TEST_ORGANIZATION;

async function signIn(page:Page, login:string, secret:string) {
  await page.goto("/operator#users");
  await page.getByLabel("운영자 아이디").fill(login);
  await page.getByLabel("비밀번호", {exact:true}).fill(secret);
  await button(page,"로그인").click();
  await expect(page.getByRole("heading",exact("사용자 관리"))).toBeVisible();
}

async function noOverflow(page:Page, widths=[320,390,760,1366]) {
  for(const width of widths) {
    await page.setViewportSize({width,height:860});
    const clipped=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll(
      ".op-users, .op-scope, .op-team, .op-account-filters, .op-members, .staff-heading, dialog[open]",
    )].filter(n=>n.clientWidth>0 && n.scrollWidth>n.clientWidth+2).map(n=>n.className || n.tagName));
    expect(clipped, "width "+width).toEqual([]);
    const filters=page.locator(".op-users .directory-filters");
    if(await filters.isVisible()) {
      const positions=await filters.locator(".pick-trigger").evaluateAll(buttons=>buttons.map(button=>{
        const {top,left,right,bottom}=button.getBoundingClientRect();
        return {top,left,right,bottom};
      }));
      expect(positions.length).toBeGreaterThanOrEqual(3);
      if(width>=1366) expect(new Set(positions.map(p=>p.top)).size,"한 줄 필터").toBe(1);
      if(width<=390) expect(positions[1]?.top).toBe(positions[2]?.top);
      for(const [i,current] of positions.entries()){
        const prev=positions[i-1];
        if(!prev) continue;
        const gap=current.top===prev.top ? current.left-prev.right : current.top-prev.bottom;
        expect(gap,"필터 간격 "+width).toBeGreaterThanOrEqual(8);
      }
    }
    const excel=page.locator(".op-users :is(.people-list,.staff-heading) .excel-button").first();
    if(await excel.isVisible()) {
      const bounds=(await excel.boundingBox())!;
      expect(bounds.width,"Excel width at "+width).toBeLessThan(100);
      expect(bounds.height,"Excel height at "+width).toBeLessThanOrEqual(48);
    }
    const rows=await page.getByRole("navigation",exact("계정 종류"))
      .getByRole("link").evaluateAll(links=>links.map(item=>item.getBoundingClientRect().top));
    expect(rows).toHaveLength(3);
    expect(new Set(rows).size).toBe(1);
  }
}

test.beforeEach(async({page})=>{
  if(!operator?.startsWith("browser-") || !password || !organization?.startsWith("qa-")){
    test.skip(true,"격리된 운영자 및 기관 필요");
    return;
  }
  await signIn(page,operator,password);
});

test("사용자 관리에서 기관, 회원 아이디와 관리자 필터를 전환해도 기관 인증이 섞이지 않는다",async({page})=>{
  const tenant:string[]=[];
  page.on("request", r=>{if(new URL(r.url()).pathname.startsWith("/v1/admin/")) tenant.push(r.method());});
  const nav=page.getByRole("navigation",exact("계정 종류"));
  await expect(button(page,"조회 기관")).toHaveText("전체 기관");
  await expect(page.locator(".all-accounts .person-identity").first()).toBeVisible();
  await noOverflow(page);
  await link(page,"사용 기관 목록").click();
  const scope=page.getByLabel("기관명 또는 기관 주소");
  await scope.fill(organization!);
  await scope.press("Enter");
  const choices=page.locator(".op-users .desk-table tbody tr");
  await expect(choices).toHaveCount(1);
  await noOverflow(page);
  await choices.getByRole("checkbox").check();
  await expect(button(page,"1개 선택 해제")).toBeVisible();
  await choices.locator(".desk-pick").click();
  await link(page,"사용자 명단 보기").click();
  await expect(page.locator(".desk-heading-actions")).toContainText(organization!);
  await expect(page.locator(".directory-filters .op-scope-filter")).toBeVisible();
  const excel=page.getByTitle("사용자 Excel 다운로드",{exact:true});
  await expect(excel).toBeVisible();
  expect((await excel.boundingBox())!.width).toBeLessThan(100);
  await expect(button(page,"회원 아이디 연결")).toBeVisible();
  await noOverflow(page);
  const name="관리시험"+randomUUID().slice(0,5);
  const login="read"+randomUUID().slice(0,7);
  const secret=randomUUID();
  await button(page,"사용자 등록").click();
  const form=page.getByRole("dialog");
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="affiliation"]').fill("사용자 관리");
  await form.locator('input[name="employee_no"]').fill("qa-"+randomUUID().slice(0,8));
  await form.getByLabel("회원 아이디 (선택)").fill(login);
  await form.getByLabel("회원 비밀번호", {exact:true}).fill(secret);
  await form.getByLabel("회원 비밀번호 확인", {exact:true}).fill(secret);
  const district=form.getByLabel("거주지",{exact:true});
  if(await district.isVisible()) await district.fill("모의구");
  await form.getByRole("button",{name:/^종료 일시(?: · |$)/}).click();
  await button(page,"다음 달").click();
  await page.getByRole("dialog",{name:"종료 일시"}).getByRole("button",{name:/-15 /}).first().click();
  await button(page,"적용").click();
  await button(form,"저장").click();
  await expect(form).toHaveCount(0);
  const find=page.getByLabel("사용자 검색",{exact:true});
  await find.fill(login);
  await find.press("Enter");
  const row=page.locator(".record-list tbody tr").filter({hasText:name});
  await expect(row).toContainText("아이디 "+login);
  await row.getByRole("checkbox").check();
  await row.locator(".person-identity").click();
  await expect(form).toContainText(login);
  await expect(form).toContainText(organization!);
  await page.keyboard.press("Escape");
  await expect(row.getByRole("checkbox")).toBeChecked();
  await button(row,"이력").click();
  await button(page,"사용자 목록").click();
  await expect(row).toBeVisible();
  await button(page,"회원 아이디 연결").click();
  await page.getByRole("option",exact("아이디 미연결")).click();
  await expect(page.getByText("조건에 맞는 사용자가 없습니다.")).toBeVisible();
  await link(nav,"기관 관리자").click();
  await button(page,"권한").click();
  await page.getByRole("option",exact("조직 관리자")).click();
  await expect(page.locator(".op-admin-list").first()).toContainText("owner");
  await expect(button(page,"이용 중지")).toBeDisabled();
  const staff=page.locator(".staff-accounts li").first();
  await staff.getByRole("checkbox").check();
  await staff.locator(".staff-identity").click();
  await expect(form).toContainText("기관 관리자 정보");
  await expect(form).toContainText(organization!);
  await noOverflow(page);
  await page.keyboard.press("Escape");
  const [download,request]=await Promise.all([
    page.waitForEvent("download"),
    page.waitForRequest(r=>r.url().includes("/administrators?")&&r.url().includes("excel=true")),
    page.getByTitle("관리자 계정 Excel 다운로드").click(),
  ]);
  expect(new URL(request.url()).searchParams.getAll("picked")).toHaveLength(1);
  await expect(download.failure()).resolves.toBeNull();
  await noOverflow(page);
  await link(nav,"기관 사용자").click();
  await expect(row).toBeVisible();
  await button(page,"조회 기관").click();
  await page.getByRole("option",exact("전체 기관")).click();
  await expect(page.locator(".all-accounts")).toBeVisible();
  await find.fill(login);
  await find.press("Enter");
  await expect(row).toContainText(organization!);
  await row.getByRole("checkbox").check();
  const [book]=await Promise.all([page.waitForEvent("download"),page.getByTitle("선택 사용자 Excel 다운로드").click()]);
  expect(await book.failure()).toBeNull();
  await row.locator(".person-identity").click();
  await expect(form).toContainText(login);
  await page.keyboard.press("Escape");
  await link(nav,"기관 관리자").click();
  await expect(button(page,"조회 기관")).toHaveText("전체 기관");
  await expect(page.locator(".all-accounts .person-identity").first()).toBeVisible();
  await noOverflow(page);
  await link(nav,"기관 사용자").click();
  await link(page,"사용 기관 목록").click();
  await expect(scope).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(tenant).toEqual([]);
});

test("운영자 초대부터 수락, 계정 이용 중지, 접속 종료와 권한 제한까지",async({page,browser,baseURL})=>{
  await link(page.getByRole("navigation",exact("계정 종류")),"운영자").click();
  await expect(button(page,"운영자 초대")).toBeVisible();
  await noOverflow(page);
  const login="pilot-"+randomUUID().slice(0,8);
  const secret=randomUUID();
  await button(page,"운영자 초대").click();
  const modal=page.getByRole("dialog");
  await modal.getByLabel("운영자 아이디",{exact:true}).fill(login);
  await modal.getByLabel("내 비밀번호",{exact:true}).fill(password!);
  await modal.getByRole("checkbox").check();
  await button(modal,"초대 코드 발급").click();
  const code=await modal.locator(".copy-value span").innerText();
  await button(modal,"닫기").last().click();
  const search=page.getByRole("searchbox",exact("운영자 아이디 검색"));
  await search.fill(login);
  await search.press("Enter");
  const row=page.locator(".op-team tbody tr").filter({hasText:login});
  await expect(row).toContainText("초대 중");
  const guest=await browser.newContext({baseURL});
  try {
    const second=await guest.newPage();
    await second.goto("/operator");
    await button(second,"초대 수락 · 계정 복구").click();
    const activation=second.getByRole("dialog");
    await activation.getByLabel("운영자 아이디").fill(login);
    await activation.getByLabel("일회용 코드").fill(code);
    await activation.getByLabel("새 비밀번호",{exact:true}).fill(secret);
    await activation.getByLabel("새 비밀번호 확인",{exact:true}).fill(secret);
    await button(activation,"비밀번호 설정").click();
    await expect(second.getByText("비밀번호가 설정되었습니다.",{exact:false})).toBeVisible();
    await signIn(second, login, secret);
    await link(second.getByRole("navigation",exact("계정 종류")),"운영자").click();
    await expect(second.locator(".op-team tbody")).toContainText(login);
    await expect(button(second,"운영자 초대")).toHaveCount(0);
    await expect(second.locator(".op-team-help")).toContainText("조회 전용");
    await button(page,"새로고침").first().click();
    await expect(row).toContainText("이용 중");
    await row.locator(".desk-pick").click();
    await button(page,login+" 관리").click();
    await button(modal,"이용 중지").click();
    await modal.getByLabel("내 비밀번호",{exact:true}).fill(password!);
    await modal.getByRole("checkbox").check();
    await button(modal,"이용 중지").click();
    await expect(row).toContainText("중지");
    await second.reload();
    await expect(button(second,"로그인")).toBeVisible();
  } finally { await guest.close(); }
});
