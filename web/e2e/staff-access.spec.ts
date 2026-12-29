import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";

const exact=(name:string)=>({name,exact:true});
const button=(page:Page|Locator,name:string)=>page.getByRole("button",exact(name));

test("직원이 초대를 수락하고 다른 브라우저 한 곳을 종료한 뒤 직접 암호를 변경한다",async({page,browser,baseURL})=>{
  const operator=process.env.FP_TEST_CONTROL_LOGIN;
  const password=process.env.FP_TEST_CONTROL_PASSWORD;
  const organization=process.env.FP_TEST_ORGANIZATION;
  if(!operator?.startsWith("browser-")||!password||!organization?.startsWith("qa-")) {
    test.skip(true,"격리된 운영자 및 기관이 필요합니다.");
    return;
  }
  const login="staff-"+randomUUID().slice(0,8);
  const secret=randomUUID();
  const next=randomUUID();
  // Precompile the other route before WebKit navigates away from the operator.
  await page.request.get("/admin");
  await page.goto("/operator#list?q="+organization);
  await page.getByLabel("운영자 아이디").fill(operator);
  const field=page.getByLabel("비밀번호",{exact:true});
  await expect(field).toHaveAttribute("type","password");
  await button(page,"입력 내용 보기").click();
  await expect(field).toHaveAttribute("type","text");
  await button(page,"입력 내용 숨기기").click();
  await field.fill(password);
  await button(page,"로그인").click();
  await page.locator(".desk-companies .desk-pick").click();
  await page.getByRole("link",exact("기관 정보 수정")).click();
  await page.getByRole("link",exact("관리자·사업장")).click();
  await button(page,"직원 초대").click();
  const modal=page.locator("dialog[open]");
  await modal.getByLabel("관리자 아이디").fill(login);
  await button(modal,"담당 사업장").click();
  await page.getByRole("option").first().click();
  await modal.getByRole("checkbox").check();
  await modal.getByLabel("내 운영자 비밀번호",{exact:true}).fill(password);
  await button(modal,"초대 코드 발급").click();
  const code=await modal.locator(".copy-value span").innerText();
  await modal.getByRole("button",exact("닫기")).last().click();
  await expect(page.locator(".op-admin-list").getByText(login)).toBeVisible();
  const staff=await browser.newContext({baseURL,viewport:{width:360,height:740}});
  const other=await browser.newContext({baseURL});
  try {
    // Open the invitation without the issuing operator’s cookies, as a staff member would.
    const page=await staff.newPage();
    const modal=page.locator("dialog[open]");
    await page.goto("/admin");
    await button(page,"초대 수락 · 계정 복구").click();
    await modal.getByLabel("조직 코드").fill(organization);
    await modal.getByLabel("관리자 아이디").fill(login);
    await modal.getByLabel("일회용 코드").fill(code);
    await modal.getByLabel("새 비밀번호",{exact:true}).fill(secret);
    await modal.getByLabel("새 비밀번호 확인",{exact:true}).fill(secret);
    await button(modal,"비밀번호 설정").click();
    await expect(page.getByText("비밀번호가 설정되었습니다.",{exact:false})).toBeVisible();
    const signin=async(target:Page,key:string)=>{
      await target.goto("/admin");
      await target.getByLabel("조직 코드").fill(organization);
      await target.getByLabel("계정",{exact:true}).fill(login);
      await target.getByLabel("비밀번호",{exact:true}).fill(key);
      await button(target,"로그인").click();
      await expect(button(target,"내 계정")).toBeVisible();
    };
    const remote=await other.newPage();
    await signin(remote,secret);
    await signin(page,secret);
    await button(page,"내 계정").click();
    await button(page,"로그인한 기기").click();
    await expect(modal.getByText("현재 접속")).toBeVisible();
    expect(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await button(modal,"접속 종료").click();
    await button(modal,"접속 종료").click();
    await expect(modal.getByRole("listitem")).toHaveCount(1);
    await button(modal,"닫기").last().click();
    await remote.reload();
    await expect(button(remote,"로그인")).toBeVisible();
    await button(page,"내 계정").click();
    await button(page,"비밀번호 변경").click();
    await modal.getByLabel("현재 비밀번호",{exact:true}).fill(secret);
    await modal.getByLabel("새 비밀번호",{exact:true}).fill(next);
    await modal.getByLabel("새 비밀번호 확인",{exact:true}).fill(next);
    await button(modal,"변경 후 로그아웃").click();
    await expect(button(page,"로그인")).toBeVisible();
    await signin(page,next);
  } finally {await staff.close();await other.close();}
});
