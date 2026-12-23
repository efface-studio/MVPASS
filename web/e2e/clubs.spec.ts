import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";

const at=Date.parse("2026-12-24T11:00:00+09:00");
const club={id:randomUUID(),name:"주말 밴드",field:"음악",summary:"합주와 공연",
  description:"매주 토요일에 만나 공연을 준비합니다.",target:"청소년",meeting_info:"토요일 · 음악실",
  role:"member",manages:false,member_count:3,recruiting:true,active:true,pending:0};
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});

async function openClub(page:Page,deadlines:number[],count=0){
  await page.clock.install({time:new Date(at)});
  const member={name:"테스트 회원",site:"본점",kinds:[],csrf:randomUUID(),clubs:true,qr:true,expires_at:at/1000+3600};
  const attendance=[
    ...deadlines.map((seconds,i)=>({id:randomUUID(),title:(i+1)+"부 합주",day:"2026-12-24",status:null,closes_at:at/1000+seconds})),
    ...Array.from({length:count},(_,i)=>({id:randomUUID(),title:"지난 연습 "+(count-i),
      day:new Date(at-86400000*(i+1)).toISOString().slice(0,10),closes_at:null,status:i%2?"present":"late"})),
  ];
  const posts=[{id:randomUUID(),kind:"notice",title:"겨울 정기 공연 안내",body:"소극장으로 오세요.",published_at:at/1000}];
  await page.route("**/v1/tenant/home",route=>route.fulfill({json:{name:"문화센터",slug:"sample",member:true,sites:[]}}));
  await page.route("**/v1/member/session",route=>route.fulfill({json:member,headers:{Date:new Date(at).toUTCString()}}));
  await page.route("**/v1/member/me",route=>route.fulfill({json:member}));
  await page.route("**/v1/member/oauth",route=>route.fulfill({json:{enabled:[],linked:[]}}));
  await page.route("**/v1/member/clubs?*",route=>route.fulfill({json:[club]}));
  await page.route("**/v1/member/clubs/"+club.id+"?*",route=>route.fulfill({json:{
    club,role:"member",manages:false,applications:[],attendance,posts,members:[{name:"김**",role:"leader"}],
  }}));
  await page.goto("/member");
  await button(page,"동아리").click();
  await page.getByRole("button",{name:/주말 밴드/}).click();
  await expect(page.getByRole("heading",{name:"활동 출석"})).toBeVisible();
}

test("오래된 기록이 있어도 출석할 활동과 최신 소식이 먼저 보이고 필요할 때 기록을 펼친다",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await openClub(page,[300],52);
  await expect(button(page,"출석 코드 입력")).toBeInViewport();
  await expect(page.getByRole("heading",{name:"겨울 정기 공연 안내"})).toBeInViewport();
  const summary=page.locator("summary").filter({hasText:"내 출석 기록"});
  await expect(summary).toContainText("52건");
  const records=page.locator(".club-records li");
  await expect(records).toHaveCount(0);
  await summary.press("Enter");
  await expect(records).toHaveCount(10);
  await expect(records.first()).toContainText("지난 연습 52");
  await page.getByRole("button",{name:/기록 더 보기/}).press("Enter");
  await expect(records).toHaveCount(20);
  await summary.press("Space");
  await expect(records).toHaveCount(0);
  await page.locator("summary").filter({hasText:"동아리 소개"}).click();
  await expect(page.getByText(club.description)).toBeVisible();
  await expect(page.getByText("김** · 회장")).toBeVisible();
  for(const width of [320,390,820,1366]){
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
});

test("여러 활동 중 마감된 코드만 만료하고 입력한 값은 다음 활동에 남기지 않는다",async({page})=>{
  let posts=0;
  await page.route("**/v1/member/clubs/*/sessions/*/check",r=>{posts++;return r.fulfill({json:{status:"present"}});});
  await openClub(page,[45,180]);
  const check=button(page,"출석 코드 입력");
  await expect(check).toHaveCount(2);
  await expect(check.first()).toHaveAccessibleDescription(/1부 합주/);
  await expect(check.last()).toHaveAccessibleDescription(/2부 합주/);
  await check.first().click();
  const dialog=page.getByRole("dialog",{name:"동아리 출석"});
  await dialog.getByLabel("출석 코드").fill("1234");
  await page.clock.fastForward(46000);
  await expect(dialog.getByRole("status")).toContainText("입력 시간이 끝났어요");
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(dialog.getByRole("button",{name:"출석 확인"})).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(check).toHaveCount(1);
  await check.click();
  await expect(dialog).toContainText("2부 합주");
  await expect(dialog.getByLabel("출석 코드")).toHaveValue("");
  await page.keyboard.press("Escape");
  await page.clock.setSystemTime(new Date(at+181000));
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(check).toHaveCount(0);
  await expect(page.getByText(/지금은 출석할 활동이 없어요/)).toBeVisible();
  expect(posts).toBe(0);
});

test("아직 활동이 없으면 빈 출석 기록이나 코드 요청 없이 소식을 읽을 수 있다",async({page})=>{
  await openClub(page,[]);
  await expect(page.getByText(/아직 등록된 활동이 없습니다/)).toBeVisible();
  await expect(button(page,"출석 코드 입력")).toHaveCount(0);
  await expect(page.locator("summary").filter({hasText:"내 출석 기록"})).toHaveCount(0);
  await expect(page.getByText("소극장으로 오세요.")).toBeVisible();
});
