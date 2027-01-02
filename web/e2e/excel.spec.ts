import { test, expect } from "@playwright/test";
import { expectExcel } from "./expectExcel";

const names:Record<string,string>={
  people:"사용자",audit:"감사 기록",sites:"사업장",devices:"키오스크",bookings:"예약관리",
  visits:"출석이용기록",logs:"인증기록",list:"기관 목록",changes:"변경 이력",
  inquiries:"도입 문의",approvals:"기기 승인",features:"사용 기능",ota:"업데이트 기기",history:"전체 발행 기록",
};
for(const width of [1360,360]){
test("기관 관리자 목록의 Excel 로고와 저장 파일 "+width,async ({page})=>{
  test.setTimeout(60000);
  await page.setViewportSize({width,height:844});
  const org=process.env.FP_TEST_ORGANIZATION,password=process.env.FP_TEST_PASSWORD;
  if(!org?.startsWith("qa-")||!password)throw new Error("격리된 브라우저 DB가 필요합니다.");
  await page.goto("/admin");
  await page.getByLabel("조직 코드").fill(org);
  await page.getByLabel("계정",{exact:true}).fill("owner");
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button",{name:"로그인",exact:true}).click();
  await expect(page.getByRole("heading",{name:"운영 현황"})).toBeVisible();
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  for(const tab of ["people","sites","devices","bookings","visits","logs","audit"]){
    await page.goto("/admin#"+tab);
    await expectExcel(page,names[tab]!);
    if(tab==="sites"||tab==="visits"||tab==="bookings"){
      const excel=page.getByTitle(names[tab]+" Excel 다운로드",{exact:true});
      const primary=button(tab==="sites"?"사업장 등록":tab==="visits"?"직접 출석 확인":"예약 등록");
      await expect(primary).toBeVisible();
      await expect.poll(async()=>{
        const [a,b]=await Promise.all([excel.boundingBox(),primary.boundingBox()]);
        return !!a&&!!b&&Math.abs(a.y-b.y)<2&&a.x+a.width<=b.x;
      },{message:tab+" 작업 행"}).toBeTruthy();
    }
    if(tab==="people"){
      await button("회원 웹 관리").click();
      await button("승인 대기").click();
      await expectExcel(page,"가입대기");
      await button("승인된 회원").click();
      await expectExcel(page,"회원계정");
      await page.keyboard.press("Escape");
    }else if(tab==="devices"){
      await button("호출 내역").click();
      await expectExcel(page,"직원호출");
      await page.keyboard.press("Escape");
    }
  }
  await page.goto("/admin#performance");
  await expectExcel(page,"운영실적",true);
  await page.goto("/admin#applications");
  await button("현장 입퇴장").click();
  await expectExcel(page,"현장입퇴장");
});

test("운영자 기관·변경·문의·승인·기능·업데이트 목록의 Excel 다운로드 "+width,async({page})=>{
  test.setTimeout(60000);
  await page.setViewportSize({width,height:844});
  const login=process.env.FP_TEST_CONTROL_LOGIN, password=process.env.FP_TEST_CONTROL_PASSWORD;
  test.skip(!login?.startsWith("browser-")||!password,"격리된 운영자 테스트 DB가 필요합니다.");
  if(!login||!password)return;
  await page.goto("/operator");
  await page.getByLabel("운영자 아이디").fill(login);
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button",{name:"로그인",exact:true}).click();
  await expect(page.getByRole("heading",{name:"기업·기관 목록"})).toBeVisible();
  for(const tab of ["list","inquiries","changes","approvals","features","ota"]){
    await page.goto("/operator#"+tab);
    await expectExcel(page,names[tab]!);
    if(tab==="approvals"){
      const tools=page.getByRole("search",{name:"기기 검색"});
      await tools.getByRole("searchbox").fill("lab");
      await tools.getByRole("button",{name:"검색",exact:true}).click();
      await expect(tools.getByRole("status")).toContainText("검색 결과");
      await expectExcel(page,"기기 승인");
      await tools.getByRole("button",{name:"초기화"}).click();
      await expect(tools.getByRole("searchbox")).toHaveValue("");
    }
    if(tab==="ota"){
      await page.getByRole("button",{name:"발행 기록"}).click();
      await expectExcel(page,"전체 발행 기록");
    }
  }
  const org=process.env.FP_TEST_ORGANIZATION;
  if(!org?.startsWith("qa-"))throw Error("격리된 기관이 필요합니다.");
  await page.goto("/operator#staff?q="+org);
  await page.locator(".desk-companies tbody tr").filter({hasText:org}).locator(".desk-pick").click();
  await page.locator(".desk-inspect-body .desk-edit").click();
  await expectExcel(page,"관리자 계정");
});
}
