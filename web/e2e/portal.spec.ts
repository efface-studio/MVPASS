import { test, expect, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { consentVersion } from "../src/lib/applications";
import { calendarFile } from "../src/lib/memberCalendar";

const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const widths=[320,360,430,520,768,820,1024,1440];

const entry={
  kind:"room" as const,state:"approved" as const,id:randomUUID(),resource_name:"강의실 A반",
  starts:1800000000,ends:1800007200,submitted_at:1790000000,updated_at:1790000001,
  event_name:null,event_id:null,event_location:null,started_at:null,finished_at:null,quantity:4,
};
async function fits(page:Page,...stacks:[Locator,Locator][]){
  for(const width of widths){
    await page.setViewportSize({width,height:780});
    const layout=await page.getByRole("main").evaluate(main=>{
      const {clientWidth,scrollWidth}=document.documentElement;
      const rect=main.getBoundingClientRect();
      return {clientWidth,scrollWidth,width:rect.width,offset:rect.left-(clientWidth-rect.right)};
    });
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth+1);
    expect(layout.width).toBe(Math.min(520,layout.clientWidth));
    expect(Math.abs(layout.offset)).toBeLessThanOrEqual(1);
    for(const [above,below] of stacks){
      const bottom=await above.evaluate(el=>el.getBoundingClientRect().bottom);
      const top=await below.evaluate(el=>el.getBoundingClientRect().top);
      expect(bottom, width+"px에서 위아래로 배치").toBeLessThanOrEqual(top);
    }
  }
}

async function install(page:Page,member:object|null,home:object={
  slug:"sample",member:true,signup:false,name:"서울특별시 어린이 청소년 생활문화 지원센터",sites:[],
  branding:{revision:2,accent:"#fed900",logo:null},
}){
  await page.route("**/v1/member/home",r=>r.fulfill({json:{home,session:member}}));
  await page.route("**/v1/member/oauth",r=>r.fulfill({json:{enabled:[],linked:[]}}));
}

test("가입 중단 기관은 로그인과 계정 찾기만 제공하고 이용 안내를 키보드로 열 수 있다",async({page})=>{
  await install(page,null);
  await page.goto("/member");
  await expect(button(page,"로그인")).toBeVisible();
  await expect(button(page,"회원가입")).toHaveCount(0);
  await button(page,"이용 안내").press("Enter");
  await expect(page.getByRole("dialog")).toContainText("온라인 회원가입");
  await expect(page.getByRole("dialog")).toContainText("아이디 찾기");
  await expect(page.getByRole("dialog")).toContainText("비밀번호 재설정");
  await expect(page.getByRole("dialog")).not.toContainText("비밀번호 변경");
  await page.keyboard.press("Escape");
  await expect(button(page,"이용 안내")).toBeFocused();
  await expect(button(page,"아이디 찾기")).toBeVisible();
  await fits(page,[page.locator(".signin-intro"),page.locator(".portal-forms")]);
});

test("비회원 지점 링크는 로그인 화면에서 제공하고 계정 찾기에 들어가면 감춘다",async({page})=>{
  const home={slug:"sample",member:true,signup:true,name:"문화센터",sites:[{name:"별관",location:"1층",key:"branch"}]};
  await install(page,null,home);
  await page.goto("/member");
  const branch=page.getByRole("link",{name:/별관/});
  await expect(branch).toHaveAttribute("href","/apply#branch");
  await fits(page,[page.locator(".signin-intro"),page.locator(".portal-forms")],[button(page,"회원가입"),branch]);
  await button(page,"아이디 찾기").click();
  await expect(page.getByRole("heading",{name:"아이디 찾기"})).toBeVisible();
  await expect(branch).toHaveCount(0);
  await button(page,"로그인으로").click();
  await expect(branch).toBeVisible();
});

test("지점 신청 링크는 PC에서도 신청자 이름과 연락처를 한 열에 표시한다",async({page})=>{
  const site=["a".repeat(32),"b".repeat(32),"c".repeat(64)].join(".");
  const catalog={
    name:"본관",organization:"문화센터",location:"",consent:consentVersion,retention_days:30,
    kinds:["room"],forms:{room:{revision:1,fields:[],name_rule:"required",phone_rule:"required"}},
    resources:[{id:randomUUID(),kind:"room",name:"연습실",units:8,photo:null}],events:[],
  };
  await page.route("**/v1/apply/catalog",route=>route.fulfill({json:catalog}));
  await page.goto("/apply#"+site);
  await button(page,"대관 장소").click();
  await page.getByRole("option",{name:/연습실/}).click();
  await fits(page,[page.getByLabel("신청자 이름"),page.getByLabel("연락처")]);
});

test("긴 기관명이 삽화와 겹치지 않고 시설 목록은 화면을 넓혀도 한 열로 유지된다",async({page})=>{
  const name="서울특별시 중구 청소년문화예술센터";
  const policy={modules:["facility_home"],kinds:["room"]};
  const site={id:randomUUID(),name,key:"branch",location:""};
  await install(page,null,{...policy,slug:"sample",member:true,signup:false,name,sites:[site]});
  const resources=["강의실","연습실"].map(name=>({id:randomUUID(),kind:"room",name,units:8,photo:null}));
  const catalog={...policy,resources,events:[],forms:{},consent:consentVersion,retention_days:30};
  await page.route("**/v1/apply/catalog",r=>r.fulfill({json:catalog}));
  await page.goto("/member");
  const rooms=page.locator(".yc-list .yc-row");
  await expect(rooms).toHaveCount(2);
  const heading=page.getByRole("heading",{name,exact:true});
  await expect(heading).toBeVisible();
  await fits(page,[rooms.first(),rooms.last()],[heading,page.locator(".campus")]);
});

test("비회원 지점의 이용 안내에는 계정 메뉴와 회원용 안내가 없다",async({page})=>{
  await page.route("**/v1/member/home",r=>r.fulfill({json:{session:null,home:{
    slug:"public",member:false,name:"공연장",sites:[{name:"분관",key:"branch",location:"지하"}],
  }}}));
  await page.goto("/member");
  await button(page,"이용 안내").click();
  const dialog=page.getByRole("dialog");
  await expect(dialog).toContainText("비회원");
  await expect(dialog).toContainText("내역 주소");
  await expect(dialog).not.toContainText(/아이디|비밀번호|회원가입|QR|간편 로그인/);
  await fits(page);
  await page.keyboard.press("Escape");
  await expect(button(page,"이용 안내")).toBeFocused();
});

test("신규 접수가 닫혀도 기존 내역을 검색하고 확정된 이용 일정을 저장한다",async({page})=>{
  await page.clock.setFixedTime(new Date((entry.starts-86400)*1000));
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
  await expect(summary.locator("time")).toHaveAttribute("datetime","2027-01-15T17:00+09:00");
  await expect(summary).toContainText("17:00");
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
  await install(page,{...settings,name:"이용자",site:"문화원",csrf:randomUUID(),clubs:false,qr:false},{
    ...settings,slug:"sample",member:true,signup:false,name:"문화원",sites:[],
  });
  const start=Math.floor(Date.now()/1000)+86400;
  const events=["여름 음악 교실","그림 그리기"].map((name,i)=>({
    id:randomUUID(),name,location:i?"야외 공원":"소극장",units:2,registered:i?2:0,
    wait_limit:0,waiting:0,starts:start+86400*i,ends:start+86400*i+1800,
  }));
  await page.route("**/v1/member/catalog",r=>r.fulfill({json:{...settings,events,resources:[],forms:{}}}));
  await page.goto("/member");
  await expect(page.getByRole("group",{name:"문화 체험 날짜 선택"})).toBeVisible();
  await expect(page.getByRole("button",{name:/여름 음악 교실/})).toContainText("2자리 남음");
  await fits(page,[page.getByRole("group",{name:"문화 체험 날짜 선택"}),page.locator(".yc-schedule")]);
  const search=page.getByRole("searchbox",{name:"이름, 장소로 일정 검색"});
  await search.fill("공원");
  await expect(page.getByRole("button",{name:/여름 음악 교실/})).toHaveCount(0);
  await page.getByRole("button",{name:/접수 마감.*그림 그리기/}).click();
  await expect(page.getByText("접수가 마감되었습니다.")).toBeVisible();
  await expect(page.getByLabel("신청자 이름")).toHaveCount(0);
  await button(page,"문화 체험 일정").click();
  await expect(search).toHaveValue("공원");
});

async function openProgramSchedule(page:Page,calendar=true){
  await page.clock.install({time:new Date("2026-12-31T23:59:20+09:00")});
  const settings={modules:calendar?["program_calendar"]:["facility_home"],kinds:["visitor"],operations:{program_title:"겨울 방학 체험"}};
  await install(page,{...settings,name:"가상 회원",site:"청소년센터",csrf:randomUUID(),clubs:false,qr:false},{
    ...settings,slug:"sample",member:true,signup:false,name:"청소년센터",sites:[],
  });
  function program(name:string,from:string,to:string,registered=0,wait_limit=0){
    const time=(value:string)=>Date.parse(value+"+09:00")/1000;
    return {id:randomUUID(),name,location:"문화관",starts:time(from),ends:time(to),units:1,registered,waiting:0,wait_limit};
  }
  const events=[
    program("연말 영화제","2026-12-31T21:00","2027-01-01T00:00"),
    program("겨울 캠프","2026-12-31T23:00","2027-01-02T00:00",1,3),
    program("음악 교실","2027-01-01T12:00","2027-01-01T14:00",1),
    program("과학 교실","2027-01-03T10:00","2027-01-03T11:00"),
    program("드럼 교실","2027-02-01T10:00","2027-02-01T11:00")
  ];
  await page.route("**/v1/member/catalog",r=>r.fulfill({json:{...settings,events,resources:[],forms:{}}}));
  await page.goto("/member");
}

test("연말에 여러 날 걸친 행사와 자정에 끝나는 행사를 구분하고 날짜를 키보드로 선택한다",async({page})=>{
  await page.setViewportSize({width:320,height:744});
  await openProgramSchedule(page);
  const grid=page.getByRole("group",{name:"겨울 방학 체험 날짜 선택"});
  const last=button(page,"2026. 12. 31. 목요일, 겨울 방학 체험 2건");
  const first=button(page,"2027. 1. 1. 금요일, 겨울 방학 체험 2건");
  await expect(last).toHaveAttribute("aria-current","date");
  await expect(grid.locator("button[tabindex='0']")).toHaveCount(1);
  await last.click();
  await expect(page.getByRole("button",{name:/연말 영화제/})).toBeInViewport({ratio:.95});
  await last.press("ArrowLeft");
  await expect(last).toBeFocused();
  await last.press("ArrowRight");
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute("aria-pressed","true");
  await expect(page.getByRole("button",{name:/대기 접수.*겨울 캠프/})).toBeVisible();
  await expect(page.getByRole("button",{name:/연말 영화제/})).toHaveCount(0);
  await first.press("End");
  const second=button(page,"2027. 1. 2. 토요일, 겨울 방학 체험 0건");
  await expect(second).toBeFocused();
  await button(page,"다음 일정 보기").click();
  await expect(button(page,"2027. 1. 3. 일요일, 겨울 방학 체험 1건")).toHaveAttribute("aria-pressed","true");
  await button(page,"이전 달").click();
  await expect(last).toBeVisible();
  await button(page,"다음 달").click();
  await expect(first).toHaveAttribute("aria-pressed","true");
  await first.press("PageDown");
  await expect(button(page,"2027. 2. 1. 월요일, 겨울 방학 체험 1건")).toBeFocused();
  await button(page,"오늘").click();
  await expect(last).toHaveAttribute("aria-pressed","true");
  await page.clock.fastForward(62000);
  await expect(first).toHaveAttribute("aria-current","date");
  await expect(first).toHaveAttribute("aria-pressed","true");
  await expect(button(page,"이전 달")).toBeDisabled();
  await fits(page);
});

test("전체 목록과 달력에 마감 제외를 적용해도 대기 접수는 남기고 상세에서 돌아오면 조건을 유지한다",async({page})=>{
  await openProgramSchedule(page);
  const filter=page.getByRole("checkbox",{name:"마감 제외"});
  await button(page,"목록 보기").click();
  await expect(page.locator(".yc-row")).toHaveCount(5);
  await fits(page);
  const closed=page.getByRole("button",{name:/접수 마감.*음악 교실/});
  await closed.click();
  await expect(page.getByText("접수가 마감되었습니다.")).toBeVisible();
  await expect(page.getByRole("heading",{name:"음악 교실",exact:true})).toBeFocused();
  await button(page,"겨울 방학 체험 일정").click();
  await expect(closed).toBeFocused();
  await expect(closed).toBeInViewport();
  await expect(button(page,"달력 보기")).toBeVisible();
  await filter.check();
  await expect(closed).toHaveCount(0);
  await expect(page.locator(".yc-row")).toHaveCount(4);
  await expect(page.getByRole("button",{name:/대기 접수.*겨울 캠프/})).toBeVisible();
  await button(page,"달력 보기").click();
  await button(page,"다음 달").click();
  await expect(button(page,"2027. 1. 1. 금요일, 겨울 방학 체험 1건")).toBeVisible();
  const query=page.getByRole("searchbox");
  await query.fill("음악");
  await expect(page.getByText("검색 결과가 없어요")).toBeVisible();
  await button(page,"전체 일정 보기").click();
  await expect(filter).not.toBeChecked();
  await expect(query).toHaveValue("");
});

test("달력을 사용하지 않는 기관은 날짜 전환 없이 목록과 마감 제외만 쓴다",async({page})=>{
  await openProgramSchedule(page,false);
  await expect(page.locator(".yc-row")).toHaveCount(5);
  await expect(page.locator(".yc-calendar")).toHaveCount(0);
  await expect(button(page,"달력 보기")).toHaveCount(0);
  await expect(button(page,"목록 보기")).toHaveCount(0);
  await page.getByRole("checkbox",{name:"마감 제외"}).check();
  await expect(page.locator(".yc-row")).toHaveCount(4);
});
