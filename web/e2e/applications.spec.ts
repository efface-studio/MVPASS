import { test, expect, type Locator, type Page } from "@playwright/test";

const button = (root: Page|Locator, name:string) => root.getByRole("button",{name,exact:true});
const dialog = (page:Page, name:string) => page.getByRole("dialog",{name,exact:true});

test.beforeEach(async ({page})=>{
  const organization=process.env.FP_TEST_ORGANIZATION;
  const password=process.env.FP_TEST_PASSWORD;
  if (!organization?.startsWith("qa-") || !password) throw Error("api에서 python -m tests.browser로 실행하세요.");
  await page.goto("/admin#applications");
  await page.getByLabel("조직 코드").fill(organization);
  await page.getByLabel("계정",{exact:true}).fill("owner");
  await page.getByLabel("비밀번호").fill(password);
  await button(page,"로그인").click();
  await expect(page.getByRole("heading",{name:"신청 관리",exact:true})).toBeVisible();
});

async function asset(page:Page, type:string, name:string) {
  await button(page,"장소·물품 관리").click();
  await button(page,type+" 등록").click();
  const form=dialog(page,type+" 등록");
  await form.getByLabel(type+" 이름").fill(name);
  await form.locator('input[name="units"]').fill("4");
  await button(form,"등록").click();
  await expect(page.getByRole("cell",{name,exact:true})).toBeVisible();
}

async function portal(page:Page) {
  await button(page,"접수 설정").click();
  const view=dialog(page,"접수 설정");
  await expect(view.getByRole("link").or(button(view,"신청 링크 발급"))).toBeVisible();
  if (await button(view,"신청 링크 발급").isVisible()) {
    await button(view,"신청 링크 발급").click();
    await button(dialog(page,"신청 링크 발급"),"발급").click();
  }
  const link=await view.getByRole("link",{name:"신청 화면 열기"}).getAttribute("href");
  if(!link || !link.includes("/apply#")) throw Error("링크가 없습니다.");
  await page.keyboard.press("Escape");
  return link;
}

async function fill(root:Page|Locator, name:string, visitor:boolean) {
  await root.getByLabel(visitor?"방문자 이름":"신청자 이름").fill(name);
  await root.getByLabel("연락처").fill("010-0000-0000");
  await root.getByLabel("소속 (선택)").fill("웹 테스트");
  if(visitor) {
    await root.getByLabel("방문 대상").fill("관리팀");
    await root.getByLabel("방문 목적").fill("회의");
  }
}

for (const [type,nav,start,finish,done,resource,kind] of [
  ["장소 대관","장소 대관","사용 시작","사용 종료","사용 완료","가상 세미나실","장소"],
  ["외부 방문","외부 방문객","입실 처리","퇴실 처리","퇴실 완료","",""],
  ["물품 대여","물품 대여","대여 처리","반납 처리","반납 완료","가상 스피커","물품"],
] as const) {
  test(type+" 신청, 연락처 확인, 승인, 이용 처리와 완료 상태 재조회",async ({page,browser})=>{
    if (resource) await asset(page,kind,resource);
    const url=await portal(page);
    const user=await browser.newPage({viewport:{width:390,height:844}});
    const invalidRequests:string[]=[];
    user.on("request",req=>{
      const address=new URL(req.url());
      if(address.search.includes(new URL(url).hash.slice(1)) || address.pathname.includes("/admin")) invalidRequests.push("누출");
    });
    await user.goto(url);
    await button(user,type).click();
    await expect(user.locator("select,input[type=date],input[type=datetime-local]")).toHaveCount(0);
    expect(await user.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    if (resource) {
      await button(user,type==="장소 대관"?"대관 장소":"대여 물품").click();
      await user.getByRole("option",{name:new RegExp(resource)}).click();
      await user.locator('[name="quantity"]').fill("3");
    }
    await button(user,"시작 일시").click();
    await expect(dialog(user,"시작 일시")).toBeVisible();
    await user.keyboard.press("Escape");
    const name=type+" 확인용";
    await fill(user,name,!resource);
    await button(user,type+" 신청").click();
    await expect(user.getByRole("main").getByRole("alert")).toBeVisible();
    await user.getByRole("checkbox").check();
    await button(user,type+" 신청").click();
    await expect(user.getByRole("heading",{name:type+" · 승인 대기"})).toBeVisible();
    await expect(user.locator("body")).not.toContainText("01000000000");
    await page.reload();
    await button(page,nav).click();
    const row=page.getByRole("row").filter({hasText:name});
    await expect(row).toHaveCount(1);
    await expect(row).not.toContainText("01000000000");
    await button(row,"상세").click();
    await button(page,"연락처·상세 정보 확인").click();
    await expect(page.getByRole("dialog")).toContainText("01000000000");
    if (!resource) await expect(page.getByRole("dialog")).toContainText("관리팀");
    await page.keyboard.press("Escape");
    for(const [op,confirm] of [["승인","신청 승인"],[start,start],[finish,finish]] as const) {
      await button(row,op).click();
      await button(dialog(page,confirm),confirm).click();
    }
    await expect(row).toContainText(done);
    await user.reload();
    await expect(user.getByRole("heading",{name:type+" · "+done})).toBeVisible();
    await expect(button(user,"신청 취소")).toHaveCount(0);
    await user.getByRole("link",{name:"다른 신청하기"}).click();
    await expect(user.getByRole("heading",{name:"이용 신청"})).toBeVisible();
    expect(invalidRequests).toHaveLength(0);
    await user.close();
  });
}

test("관리자 방문 접수, 대시보드 알림과 반려 시 신청자 정보 삭제",async ({page})=>{
  await page.setViewportSize({width:375,height:810});
  await button(page,"외부 방문객").click();
  await button(page,"외부 방문 등록").click();
  const form=dialog(page,"외부 방문 신청 등록");
  await fill(form,"오프라인 접수",true);
  await form.getByRole("checkbox").check();
  await button(form,"신청 접수").click();
  await expect(page.getByRole("table")).toContainText("오프라인 접수");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.goto("/admin");
  await page.reload();
  await button(page,"승인 대기 1건").click();
  await expect(button(page,"신청 상태")).toContainText("승인 대기");
  await button(page,"반려").click();
  await button(dialog(page,"신청 반려"),"신청 반려").click();
  await expect(page.getByText("조건에 맞는 신청이 없습니다.")).toBeVisible();
  await button(page,"초기화").click();
  await expect(page.getByRole("table")).toContainText("정보 삭제");
  await expect(page.getByRole("table")).not.toContainText("오프라인 접수");
});

test("외부 신청 취소와 만료된 신청 주소 차단",async ({page,browser})=>{
  const url=await portal(page);
  const user=await browser.newPage();
  await user.goto(url);
  await button(user,"외부 방문").click();
  await fill(user,"직접 취소",true);
  await user.getByRole("checkbox").check();
  await button(user,"외부 방문 신청").click();
  await button(user,"신청 취소").click();
  await button(dialog(user,"신청을 취소할까요?"),"신청 취소").click();
  await expect(user.getByRole("heading",{name:"외부 방문 · 취소"})).toBeVisible();
  await button(page,"접수 설정").click();
  await button(page,"신청 중지").click();
  await button(dialog(page,"신청 링크 중지"),"중지").click();
  await expect(button(page,"신청 링크 발급")).toBeVisible();
  await user.reload();
  await expect(user.getByRole("main").getByRole("alert")).toContainText("사용할 수 없습니다");
  await user.goto(new URL(url).origin+"/apply");
  await expect(user.getByRole("heading",{name:"사업장 신청 링크가 필요합니다"})).toBeVisible();
  await user.close();
});

test("장소·물품 사진과 접수 설정, 검색, 중지, 보관 및 복구", async ({page,browser})=>{
  const name="센터 촬영용 마이크";
  await button(page,"장소·물품 관리").click();
  await button(page,"물품 등록").click();
  const editor=dialog(page,"물품 등록");
  await editor.getByLabel("물품 이름").fill(name);
  await button(editor,"무선 마이크").click();
  await button(editor,"등록").click();
  const row=page.getByRole("row").filter({hasText:name});
  await expect(row.locator(".asset-thumb")).toHaveJSProperty("naturalWidth",960);
  const link=await portal(page);
  await button(page,"접수 설정").click();
  for(const action of ["시작","중지"]){
    const title="키오스크 접수 "+action;
    await button(page,title).click();
    await button(dialog(page,title),action).click();
    await expect(page.getByRole("link",{name:"신청 화면 열기"})).toHaveAttribute("href",link);
  }
  await page.keyboard.press("Escape");
  const user=await browser.newPage({viewport:{width:375,height:810}});
  await user.goto(link);
  await button(user,"물품 대여").click();
  await button(user,"대여 물품").click();
  await user.getByRole("option",{name:new RegExp(name)}).click();
  await expect(user.getByRole("img",{name:"무선 마이크 예시 사진"})).toHaveJSProperty("naturalWidth",960);
  await user.close();
  const search=page.getByRole("searchbox",{name:"장소·물품 검색"});
  await search.fill("일치하지 않는 이름");
  await expect(row).toHaveCount(0);
  await search.fill("촬영용");
  async function change(action:string) {
    await button(row,action).click();
    await button(dialog(page,"장소·물품 "+action),action).click();
  }
  await change("접수 중지");
  await expect(button(row,"접수 재개")).toBeVisible();
  await change("보관");
  await expect(row).toHaveCount(0);
  await button(page,"접수 상태").click();
  await page.getByRole("option",{name:"보관함"}).click();
  await change("복구");
  await change("접수 재개");
  await expect(button(row,"접수 중지")).toBeVisible();
  await page.setViewportSize({width:375,height:820});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
