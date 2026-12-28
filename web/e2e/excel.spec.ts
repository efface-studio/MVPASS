import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const names:Record<string,string>={
  people:"사용자",audit:"감사 기록",sites:"사업장",devices:"키오스크",bookings:"예약관리",
  visits:"출석이용기록",logs:"인증기록",list:"기관 목록",changes:"변경 이력",
  inquiries:"도입 문의",approvals:"기기 승인",features:"사용 기능",ota:"업데이트 기기",history:"전체 발행 기록",
};
async function verifyDownload(page:Page,tab:string){
  const excel=page.getByRole("button",{name:"Excel",exact:true});
  await expect(excel,tab).toHaveAttribute("title",names[tab]+" Excel 다운로드");
  await expect(excel,tab).toBeEnabled();
  await expect.poll(()=>excel.evaluate(node=>{
    const r=node.getBoundingClientRect();
    return r.left>=0 && r.right<=window.innerWidth+1;
  }),{message:tab}).toBeTruthy();
  const mark=excel.locator(".excel-mark");
  await expect(mark).toBeVisible();
  const loaded=await mark.evaluate(async node=>{
    const src=getComputedStyle(node).backgroundImage.match(/url\(["']?([^"')]+)/)?.[1];
    if(!src)return false;
    const image=new Image();
    image.src=src;
    await image.decode();
    return image.naturalWidth>0;
  });
  expect(loaded,tab).toBeTruthy();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),{message:tab}).toBeLessThanOrEqual(1);
  const [file]=await Promise.all([page.waitForEvent("download"),excel.click()]);
  expect(file.suggestedFilename().normalize('NFC'),tab).toBe("MovePass-"+names[tab]+".xlsx");
  expect(await file.failure()).toBeNull();
  expect((await readFile(await file.path())).subarray(0,4)).toEqual(Buffer.from([80,75,3,4]));
}

for(const width of [1360,360]){
test("기관 관리자 목록의 Excel 로고와 저장 파일 "+width,async ({page})=>{
  await page.setViewportSize({width,height:844});
  const org=process.env.FP_TEST_ORGANIZATION,password=process.env.FP_TEST_PASSWORD;
  if(!org?.startsWith("qa-")||!password)throw new Error("격리된 브라우저 DB가 필요합니다.");
  await page.goto("/admin");
  await page.getByLabel("조직 코드").fill(org);
  await page.getByLabel("계정",{exact:true}).fill("owner");
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button",{name:"로그인",exact:true}).click();
  await expect(page.getByRole("heading",{name:"운영 현황"})).toBeVisible();
  for(const tab of ["people","sites","devices","bookings","visits","logs","audit"]){
    await page.goto("/admin#"+tab);
    await verifyDownload(page,tab);
  }
});

test("운영자 기관·변경·문의·승인·기능·업데이트 목록의 Excel 다운로드 "+width,async({page})=>{
  await page.setViewportSize({width,height:844});
  const login=process.env.FP_TEST_CONTROL_LOGIN, password=process.env.FP_TEST_CONTROL_PASSWORD;
  test.skip(!login?.startsWith("browser-")||!password,"격리된 운영자 테스트 DB가 필요합니다.");
  if(!login||!password)return;
  await page.goto("/operator");
  await page.getByLabel("운영자 아이디").fill(login);
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button",{name:"로그인",exact:true}).click();
  await expect(page.getByRole("heading",{name:"기업·기관 관리"})).toBeVisible();
  for(const tab of ["list","inquiries","changes","approvals","features","ota"]){
    await page.goto("/operator#"+tab);
    await verifyDownload(page,tab);
    if(tab==="ota"){
      await page.getByRole("button",{name:"발행 기록"}).click();
      await verifyDownload(page,"history");
    }
  }
});
}
