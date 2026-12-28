import {test,expect,type Page,type Locator} from "@playwright/test";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {calendarFile} from "../src/lib/memberCalendar";

const button=(scope:Page|Locator,name:string)=>scope.getByRole("button",{name,exact:true});
const dialog=(page:Page,name:string)=>page.getByRole("dialog",{name,exact:true});

async function start(page:Page){
  const org=process.env.FP_TEST_ORGANIZATION,password=process.env.FP_TEST_PASSWORD;
  if(!org?.startsWith("qa-")||!password)throw Error("격리된 테스트 기관이 필요합니다.");
  await page.goto("/admin#applications");
  await page.getByLabel("조직 코드").fill(org);
  await page.getByLabel("계정",{exact:true}).fill("owner");
  await page.getByLabel("비밀번호").fill(password);
  await button(page,"로그인").click();
  await expect(page.getByRole("heading",{name:"신청 관리",exact:true})).toBeVisible();
}
async function fits(page:Page){
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)).toBeLessThanOrEqual(1);
}

test("등록한 행사 복제와 주간 회차 휴관일 제외",async({page})=>{
  await start(page);
  await button(page,"행사 관리").click();
  await button(page,"행사 등록").click();
  const first=dialog(page,"행사 등록");
  await first.getByLabel("행사 이름").fill("정기 활동 원본");
  await first.getByLabel("행사 장소").fill("시청각실");
  await button(first,"행사 등록").click();
  const row=page.getByRole("row").filter({hasText:"정기 활동 원본"});
  await button(row,"복제").click();
  await page.setViewportSize({width:360,height:820});
  const modal=dialog(page,"행사 복제");
  await expect(modal.getByLabel("행사 장소")).toHaveValue("시청각실");
  await modal.getByLabel("행사 이름").fill("주간 회차 시험");
  await modal.getByRole("checkbox",{name:"매주 반복 등록"}).check();
  await modal.getByRole("checkbox",{name:/일 제외/}).nth(1).check();
  await expect(modal).toContainText("총 3회");
  await fits(page);
  await button(modal,"회차별 등록").click();
  await expect(modal).toHaveCount(0);
  await page.setViewportSize({width:1280,height:820});
  await expect(page.getByRole("row").filter({hasText:"주간 회차 시험"})).toHaveCount(3);
  await expect(row).toHaveCount(1);
});

test("공개 링크 신규 접수만 중지하고 같은 주소로 재개",async({page,browser})=>{
  await page.setViewportSize({width:360,height:820});
  await start(page);
  await button(page,"접수 설정").click();
  const settings=dialog(page,"접수 설정");
  const link=settings.getByRole("link",{name:"신청 화면 열기"});
  await expect(link.or(button(settings,"신청 링크 발급"))).toBeVisible();
  if(await button(settings,"신청 링크 발급").isVisible()){
    await button(settings,"신청 링크 발급").click();
    await button(dialog(page,"신청 링크 발급"),"발급").click();
  }
  const url=await link.getAttribute("href");
  if(!url)throw Error("신청 링크가 없습니다");
  await button(settings,"신규 접수만 중지").click();
  await button(dialog(page,"신규 접수만 중지"),"신규 접수만 중지").click();
  await expect(settings).toContainText("신규 접수 중지");
  await fits(page);
  const guest=await browser.newPage();
  try{
    await guest.goto(url);
    await expect(guest.getByText("신규 신청을 잠시 쉬고 있어요.")).toBeVisible();
    await button(settings,"신규 접수 재개").click();
    await button(dialog(page,"신규 접수 재개"),"신규 접수 재개").click();
    await expect(button(settings,"신규 접수만 중지")).toBeVisible();
    expect(await link.getAttribute("href")).toBe(url);
    await guest.reload();
    await expect(button(guest,"장소 대관")).toBeVisible();
  }finally{await guest.close();}
});

test("한 사업장의 여러 장소 신청을 모아 수량 검토 후 승인",async({page})=>{
  await start(page);
  await button(page,"장소·물품 관리").click();
  for(const name of ["묶음 승인 강의실 1","묶음 승인 강의실 2"]){
    await button(page,"장소 등록").click();
    const asset=dialog(page,"장소 등록");
    await asset.getByLabel("장소 이름").fill(name);
    await asset.locator('input[name="units"]').fill("8");
    await button(asset,"등록").click();
    await expect(page.getByRole("cell",{name,exact:true})).toBeVisible();
  }
  await button(page,"장소 대관").click();
  for(const [i,who] of ["단체 가","단체 나"].entries()){
    const name="묶음 승인 강의실 "+(i+1);
    await button(page,"장소 대관 등록").click();
    const form=dialog(page,"장소 대관 신청 등록");
    await button(form,"대관 장소").click();
    await page.getByRole("option",{name:new RegExp(name)}).click();
    await form.getByLabel("신청자 이름").fill(who);
    await form.getByLabel("연락처").fill("010-0000-0000");
    await form.getByRole("checkbox").check();
    await button(form,"신청 접수").click();
    await expect(page.getByRole("table")).toContainText(who);
  }
  await page.setViewportSize({width:375,height:812});
  for(const who of ["단체 가","단체 나"]){
    await page.getByRole("checkbox",{name:new RegExp(who+".*승인 선택")}).check();
  }
  await button(page,"선택 승인").click();
  const batch=dialog(page,"선택한 신청 승인");
  await expect(batch.getByRole("listitem")).toHaveCount(2);
  await fits(page);
  await button(batch,"2건 승인").click();
  await expect(batch).toHaveCount(0);
  await expect(page.getByRole("checkbox",{name:/단체.*승인 선택/})).toHaveCount(0);
});

test("회원 알림 읽음과 변경된 달력의 동일 ID·새 버전",async({page})=>{
  const id=randomUUID(),now=Math.floor(Date.now()/1000);
  const entry={
    kind:"visitor" as const,state:"approved" as const,id,resource_name:null,
    starts:now+7200,ends:now+10800,submitted_at:now-20,updated_at:now,
    event_name:"뮤지컬 수업",event_id:randomUUID(),event_location:"소극장",started_at:null,finished_at:null,quantity:1,
  };
  const before=calendarFile(entry,"본점");
  const updated={...entry,kind:"room" as const,resource_name:"강의실",event_id:null,event_name:null,event_location:null,calendar_revision:2};
  const session={name:"테스트 회원",site:"본점",csrf:randomUUID(),expires_at:now+3600,qr:false,clubs:false,kinds:[],history_kinds:["visitor","room"]};
  await page.route("**/v1/member/home",r=>r.fulfill({json:{home:{slug:"sample",member:true,signup:false,name:"문화센터",sites:[]},session}}));
  await page.route("**/v1/member/oauth",r=>r.fulfill({json:{enabled:[],linked:[]}}));
  let seen=false;
  await page.route("**/v1/member/promotions",r=>r.fulfill({json:{items:seen?[]:[entry]}}));
  await page.route("**/v1/member/promotions/"+id+"/seen",r=>{seen=true;return r.fulfill({status:204});});
  await page.route("**/v1/member/applications?*",r=>r.fulfill({json:{items:[updated],total:1}}));
  await page.setViewportSize({width:360,height:820});
  await page.goto("/member");
  await expect(page.getByText("뮤지컬 수업 참가 확정")).toBeVisible();
  await button(page,"뮤지컬 수업 알림 확인").click();
  await expect(page.getByText("뮤지컬 수업 참가 확정")).toHaveCount(0);
  expect(seen).toBe(true);
  await page.locator(".member-history summary").click();
  const [file]=await Promise.all([page.waitForEvent("download"),button(page,"변경 일정 저장").click()]);
  const text=await readFile(await file.path(),"utf-8");
  expect(before).toContain("UID:"+id+"@mvpass.kr");
  expect(text).toContain("UID:"+id+"@mvpass.kr");
  expect(text).toContain("SEQUENCE:2");
  expect(text).toContain("LAST-MODIFIED:");
  await fits(page);
});
