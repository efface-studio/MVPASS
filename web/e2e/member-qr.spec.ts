import { randomUUID } from "node:crypto";
import { test,expect,type Page,type Route } from "@playwright/test";

const at=Date.parse("2026-12-24T13:00:00+09:00");
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const image=(page:Page)=>page.getByRole("img",{name:"키오스크에 보여 줄 회원 QR 코드"});
const ticket=(page:Page)=>page.getByRole("dialog",{name:"회원 QR"});
const code=()=>({id:randomUUID().replaceAll("-",""),seconds:30,matrix:Array(33).fill("101".repeat(11))});

async function open(page:Page,respond:(route:Route)=>Promise<void>){
  await page.clock.install({time:new Date(at)});
  const member={name:"테스트 회원",site:"본점",kinds:[],csrf:randomUUID(),clubs:false,qr:true,expires_at:at/1000+3600};
  const session={json:member,headers:{Date:new Date(at).toUTCString()}};
  await page.route("**/v1/member/home",route=>route.fulfill({
    json:{home:{name:"문화센터",slug:"sample",member:true,sites:[]},session:member},
    headers:{Date:new Date(at).toUTCString()},
  }));
  await page.route("**/v1/member/me",route=>route.fulfill(session));
  await page.route("**/v1/member/oauth",route=>route.fulfill({json:{enabled:[],linked:[]}}));
  const revoked:string[]=[];
  await page.route("**/v1/member/qr*",async route=>{
    const req=route.request();
    if(req.method()!=="GET")expect(req.headers()["x-csrf"]).toBe(member.csrf);
    if(req.method()==="DELETE"){
      revoked.push(new URL(req.url()).searchParams.get("code_id")??"");
      return route.fulfill({status:204});
    }
    await respond(route);
  });
  await page.goto("/member");
  await button(page,"QR 생성").click();
  return revoked;
}

test("재발급 도중 닫으면 이전 QR을 감추고 늦게 도착한 코드만 정확히 폐기한다",async({page})=>{
  const first=code(),second=code();
  const pending=Promise.withResolvers<void>();
  let issued=0;
  const revoked=await open(page,async route=>{
    if(route.request().method()==="GET")return route.fulfill({json:{id:first.id,state:"waiting",seconds:29}});
    issued++;
    if(issued===1)return route.fulfill({json:first});
    await pending.promise;
    await route.fulfill({json:second});
  });
  try{
    await expect(image(page)).toBeVisible();
    await button(page,"QR 다시 발급").click();
    await expect.poll(()=>issued).toBe(2);
    await expect(image(page)).toHaveCount(0,{timeout:1200});
    await ticket(page).locator("header").getByRole("button",{name:"닫기"}).click();
    await expect(ticket(page)).toHaveCount(0,{timeout:1200});
  }finally{pending.resolve();}
  await expect.poll(()=>revoked.sort()).toEqual([first.id,second.id].sort());
  await expect(button(page,"QR 생성")).toBeEnabled();
  await expect(ticket(page)).toHaveCount(0);
});

test("첫 발급 대기 중에도 Esc로 닫을 수 있고 늦은 응답이 화면을 다시 열지 않는다",async({page})=>{
  const pass=code(),pending=Promise.withResolvers<void>();
  const revoked=await open(page,async route=>{
    await pending.promise;
    await route.fulfill({json:pass});
  });
  try{
    await expect(ticket(page)).toBeVisible({timeout:1500});
    await page.keyboard.press("Escape");
    await expect(ticket(page)).toHaveCount(0);
  }finally{pending.resolve();}
  await expect.poll(()=>revoked).toEqual([pass.id]);
  await expect(ticket(page)).toHaveCount(0);
});

test("기기 시계를 되돌려도 시간이 끝나면 QR을 감추고 오프라인 상태 조회를 중단한다",async({page})=>{
  const pass=code();
  let reads=0,connected=false;
  await open(page,async route=>{
    if(route.request().method()==="POST")return route.fulfill({json:pass});
    reads++;
    if(!connected)return route.abort("failed");
    return route.fulfill({json:{id:pass.id,state:"attended",moment:at/1000+28}});
  });
  await expect(image(page)).toBeVisible();
  const validity=page.getByRole("progressbar",{name:"QR 남은 시간"});
  await expect(validity).toHaveAttribute("max","30");
  await expect(validity).toHaveAttribute("aria-valuetext",/^\d+초$/);
  await page.clock.setSystemTime(new Date(at-3600000));
  await page.clock.fastForward(31000);
  await expect(image(page)).toHaveCount(0,{timeout:1200});
  await expect(validity).toHaveCount(0);
  const retry=button(page,"출석 결과 다시 확인");
  await expect(retry).toBeVisible();
  const stopped=reads;
  for(let i=0;i<3;i++)await page.clock.fastForward(12000);
  expect(reads).toBe(stopped);
  connected=true;
  await retry.click();
  await expect(ticket(page)).toContainText("출석 완료");
  await expect(image(page)).toHaveCount(0);
  expect(reads).toBe(stopped+1);
});

test("화면을 다시 열었을 때 다른 곳에서 발급한 코드의 출석을 내 결과로 표시하지 않는다",async({page})=>{
  const pass=code();
  let reads=0;
  await open(page,async route=>{
    if(route.request().method()==="POST")return route.fulfill({json:pass});
    reads++;
    return route.fulfill({json:{id:code().id,state:"attended",moment:at/1000}});
  });
  await expect(image(page)).toBeVisible();
  await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await expect(image(page)).toHaveCount(0);
  await expect(ticket(page)).not.toContainText("출석 완료");
  await expect(button(page,"QR 다시 발급")).toBeVisible();
  await page.clock.fastForward(32000);
  expect(reads).toBe(1);
});

test("만료 직전 보낸 대기 응답이 도착할 때 이미 시간이 지났다면 마지막 출석을 다시 확인한다",async({page})=>{
  const pass=code(),pending=Promise.withResolvers<void>();
  let reads=0;
  await open(page,async route=>{
    if(route.request().method()==="POST")return route.fulfill({json:pass});
    reads++;
    if(reads===1){
      await pending.promise;
      return route.fulfill({json:{id:pass.id,state:"waiting",seconds:2}});
    }
    await route.fulfill({json:{id:pass.id,state:"already_attended",moment:at/1000+29}});
  });
  try{
    await expect(image(page)).toBeVisible();
    await page.clock.fastForward(27000);
    await expect.poll(()=>reads).toBe(1);
    await page.clock.fastForward(4000);
    await expect(image(page)).toHaveCount(0);
  }finally{pending.resolve();}
  await expect(ticket(page)).toContainText("오늘은 이미 출석했어요.");
  await page.clock.fastForward(16000);
  expect(reads).toBe(2);
});

test("발급 응답이 끊겨도 시간 제한 후 다시 발급할 수 있다",async({page})=>{
  const pass=code(),pending=Promise.withResolvers<void>();
  let posts=0;
  await open(page,async route=>{
    if(route.request().method()==="GET")return route.fulfill({json:{id:pass.id,state:"waiting",seconds:25}});
    posts++;
    if(posts===1)await pending.promise;
    await route.fulfill({json:pass});
  });
  try{
    await expect.poll(()=>posts).toBe(1);
    await page.clock.fastForward(8500);
    await expect(ticket(page).getByRole("alert")).toContainText("응답이 늦어지고");
  }finally{pending.resolve();}
  await button(page,"QR 다시 발급").click();
  await expect(image(page)).toBeVisible();
  expect(posts).toBe(2);
});

test("화면을 가렸다가 돌아오면 코드 상태 확인을 마칠 때까지 이전 QR을 보여 주지 않는다",async({page})=>{
  const pass=code(),pending=Promise.withResolvers<void>();
  let reads=0;
  await open(page,async route=>{
    if(route.request().method()==="POST")return route.fulfill({json:pass});
    reads++;
    await pending.promise;
    await route.fulfill({json:{id:pass.id,state:"verified",moment:at/1000+10}});
  });
  const hide=(hidden:boolean)=>page.evaluate(hidden=>{
    Object.defineProperty(document,"hidden",{value:hidden,configurable:true});
    document.dispatchEvent(new Event("visibilitychange"));
  },hidden);
  try{
    await expect(image(page)).toBeVisible();
    await hide(true);
    await page.clock.fastForward(10500);
    expect(reads).toBe(0);
    await hide(false);
    await expect.poll(()=>reads).toBe(1);
    await expect(image(page)).toHaveCount(0);
  }finally{pending.resolve();}
  await expect(ticket(page)).toContainText("회원 확인 완료");
  await expect(ticket(page)).not.toContainText("출석 완료");
});
