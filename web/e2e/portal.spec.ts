import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { calendarFile } from "../src/lib/memberCalendar";

const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const widths=[320,360,430,768,820,1024,1440];

const entry={
  kind:"room" as const,state:"approved" as const,id:randomUUID(),resource_name:"강의실 A반",
  starts:1800000000,ends:1800007200,submitted_at:1790000000,updated_at:1790000001,
  event_name:null,event_id:null,event_location:null,started_at:null,finished_at:null,quantity:4,
};
async function fits(page:Page){
  for(const width of widths){
    await page.setViewportSize({width,height:780});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }
}

async function install(page:Page,member:object|null){
  await page.route("**/v1/tenant/home",r=>r.fulfill({json:{
    slug:"sample",member:true,signup:false,name:"서울특별시 어린이 청소년 생활문화 지원센터",sites:[],
    branding:{revision:2,accent:"#fed900",logo:null},
  }}));
  await page.route("**/v1/member/session",r=>r.fulfill({body:JSON.stringify(member),contentType:"application/json"}));
  await page.route("**/v1/member/oauth",r=>r.fulfill({json:{enabled:[],linked:[]}}));
}

test("가입 중단 기관은 로그인과 계정 찾기만 제공하고 이용 안내를 키보드로 열 수 있다",async({page})=>{
  await install(page,null);
  await page.goto("/member");
  await expect(button(page,"로그인")).toBeVisible();
  await expect(button(page,"회원가입")).toHaveCount(0);
  await button(page,"이용 안내").press("Enter");
  await expect(page.getByRole("dialog")).toContainText("온라인 회원가입");
  await page.keyboard.press("Escape");
  await expect(button(page,"아이디 찾기")).toBeVisible();
  await fits(page);
});

test("신규 접수가 닫혀도 기존 내역을 검색하고 확정된 이용 일정을 저장한다",async({page})=>{
  await install(page,{
    name:"예약자",site:"본점",csrf:randomUUID(),qr:false,clubs:false,kinds:[],history_kinds:["room","item"],
  });
  await page.route("**/v1/member/applications?*",r=>{
    const params=new URL(r.request().url()).searchParams;
    const match=(!params.get("kind")||params.get("kind")==="room")&&
      ["open","all"].includes(params.get("group")??"")&&entry.resource_name.includes(params.get("search")??"");
    return r.fulfill({json:match?{total:1,items:[entry]}:{total:0,items:[]}});
  });
  await page.goto("/member");
  const summary=page.locator(".member-history summary");
  await expect(summary).toContainText(entry.resource_name);
  await expect(page.locator(".portal-shortcuts,.member-pass")).toHaveCount(0);
  await button(page,"검색·필터").click();
  await button(page,"취소·반려").click();
  await expect(summary).toHaveCount(0);
  await button(page,"진행 중").click();
  await expect(summary).toBeVisible();
  await button(page,"신청 종류 · 전체 종류").click();
  await page.getByRole("option",{name:"물품 대여"}).click();
  await expect(page.getByText("조건에 맞는 신청이 없어요")).toBeVisible();
  await button(page,"전체 내역 보기").click();
  await page.getByRole("searchbox").fill("음악실");
  await expect(page.getByText("조건에 맞는 신청이 없어요")).toBeVisible();
  await button(page,"검색어 지우기").click();
  await summary.click();
  await expect(summary).toHaveCSS("content","none",{pseudo:"before"});
  const event=page.waitForEvent("download");
  await button(page,"캘린더에 추가").click();
  expect((await event).suggestedFilename()).toBe("MovePass.ics");
  await fits(page);
  await expect(button(page,"신청 취소")).toBeVisible();
  expect(await page.evaluate(()=>JSON.stringify(history.state))).not.toContain("음악실");
});

test("캘린더 일정은 UTC로 저장하고 여러 줄 제목을 안전하게 접는다",()=>{
  const title="연습실".repeat(18)+";1,2\\3\nBEGIN:VALARM";
  const contents=calendarFile({...entry,resource_name:title},"기관");
  expect(contents).toContain("DTSTART:20270115T080000Z");
  expect(contents).toContain("DTEND:20270115T100000Z");
  expect(contents).not.toContain("\r\nBEGIN:VALARM");
  expect(contents.replaceAll("\r\n ","")).toContain("\\;1\\,2\\\\3 BEGIN:VALARM");
  for(const line of contents.split("\r\n"))expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  expect(contents.endsWith("END:VCALENDAR\r\n")).toBe(true);
});

test("기관에서 지정한 프로그램명으로 날짜와 장소를 검색하고 마감된 일정의 신청을 차단한다",async({page})=>{
  const settings={modules:["program_calendar"],kinds:["visitor"],operations:{program_title:"문화 체험"}};
  await install(page,{...settings,name:"이용자",site:"문화원",csrf:randomUUID(),clubs:false,qr:false});
  await page.route("**/v1/tenant/home",r=>r.fulfill({json:{
    ...settings,slug:"sample",member:true,signup:false,name:"문화원",sites:[],
  }}));
  const start=Math.floor(Date.now()/1000)+86400;
  const events=["여름 음악 교실","그림 그리기"].map((name,i)=>({
    id:randomUUID(),name,location:i?"야외 공원":"소극장",units:2,registered:i?2:0,
    wait_limit:0,waiting:0,starts:start+86400*i,ends:start+86400*i+1800,
  }));
  await page.route("**/v1/member/catalog",r=>r.fulfill({json:{...settings,events,resources:[],forms:{}}}));
  await page.goto("/member");
  await expect(page.getByRole("group",{name:"문화 체험 날짜 선택"})).toBeVisible();
  await expect(page.getByRole("button",{name:/여름 음악 교실/})).toContainText("2자리 남음");
  await fits(page);
  const search=page.getByRole("searchbox",{name:"이름, 장소로 일정 검색"});
  await search.fill("공원");
  await expect(page.getByRole("button",{name:/여름 음악 교실/})).toHaveCount(0);
  await page.getByRole("button",{name:/접수 마감.*그림 그리기/}).click();
  await expect(page.getByText("접수가 마감되었습니다.")).toBeVisible();
  await expect(page.getByLabel("신청자 이름")).toHaveCount(0);
  await button(page,"문화 체험 일정").click();
  await expect(search).toHaveValue("공원");
});
