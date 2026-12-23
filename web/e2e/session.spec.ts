import {test, expect, type BrowserContext, type Page} from "@playwright/test";
import {randomUUID} from "node:crypto";

const me="**/v1/member/me";
const name="확인 회원";
const open=(page:Page)=>page.goto("/member");
const title=(page:Page)=>page.getByRole("heading",{name:name+"님"});
const login=(page:Page)=>page.getByRole("heading",{name:"회원 로그인",exact:true});
const mask="[data-checking-session]";
const waitForValidation=(page:Page)=>page.evaluate(()=>{
  window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
  window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
});

async function install(context:BrowserContext,now=Date.now()){
  const profile={name,site:"본점",csrf:randomUUID(),qr:false,clubs:false,kinds:[],expires_at:Math.floor(now/1000)+120};
  await context.route("**/v1/tenant/home",route=>route.fulfill({json:{
    member:true,name:"체험관",slug:"sample",sites:[],signup:false,
  }}));
  await context.route("**/v1/member/session",route=>route.fulfill({
    headers:{date:new Date(now).toUTCString()},json:profile,
  }));
  await context.route(me,route=>route.fulfill({json:profile}));
  await context.route("**/v1/member/oauth",route=>route.fulfill({json:{enabled:[],linked:[]}}));
  await context.route("**/v1/member/logout",route=>route.fulfill({status:204}));
  return profile;
}

test("같은 기관의 다른 탭에서 로그아웃하면 열려 있던 회원 화면도 비운다",async({page,context})=>{
  const profile=await install(context);
  await open(page);
  await expect(title(page)).toBeVisible();
  const tab=await context.newPage();
  await open(tab);
  await expect(title(tab)).toBeVisible();
  await tab.getByRole("button",{name:"로그아웃",exact:true}).click();
  await tab.getByRole("dialog").getByRole("button",{name:"로그아웃",exact:true}).click();
  await expect(login(tab)).toBeVisible();
  await page.bringToFront();
  await expect(login(page)).toBeVisible();
  await expect(page.getByText(name+"님")).toHaveCount(0);
  const entries=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]));
  expect(entries).not.toContain(profile.csrf);
  expect(entries).not.toContain(name);
});

test("뒤로 돌아온 문서는 확인 전까지 보이지 않고 계정이 바뀌면 이전 사용자 화면을 버린다",async({page,context})=>{
  const original=await install(context);
  let release!:()=>void;
  const latch=new Promise<void>(r=>{release=r;});
  await page.route(me,async route=>{
    await latch;
    return route.fulfill({json:{...original,csrf:randomUUID(),name:"교체된 사용자"}});
  });
  await open(page);
  await expect(title(page)).toBeVisible();
  await waitForValidation(page);
  await expect(page.locator(mask)).toHaveCount(1);
  await expect(page.getByText(name+"님")).not.toBeVisible();
  release();
  await expect(login(page)).toBeVisible();
  await expect(page.locator(mask)).toHaveCount(0);
  await expect(page.getByText("교체된 사용자님")).toHaveCount(0);
});

test("상태 확인 중 통신에 실패하면 재시도 후에만 회원 화면을 보여 준다",async({page,context})=>{
  await install(context);
  await open(page);
  await expect(title(page)).toBeVisible();
  await page.route(me,route=>route.abort(),{times:1});
  await waitForValidation(page);
  await expect(page.getByRole("main").getByRole("alert")).toContainText("로그인 상태");
  await expect(page.getByText(name+"님")).toHaveCount(0);
  await page.getByRole("button",{name:"다시 확인"}).click();
  await expect(title(page)).toBeVisible();
});

test("기기 시계가 빨라도 서버의 만료 시점에 사용자 화면이 사라진다",async({page,context})=>{
  const now=Date.now();
  await install(context,now);
  await page.clock.install({time:new Date(now+3600000)});
  await open(page);
  await expect(title(page)).toBeVisible();
  await page.clock.fastForward(121000);
  await expect(login(page)).toBeVisible();
  await expect(page.getByText(name+"님")).toHaveCount(0);
});

async function restrict(context:BrowserContext,mode:"storage"|"channel"|"both"){
  await context.addInitScript(which=>{
    if(which!=="storage")Object.defineProperty(window,"BroadcastChannel",{value:undefined});
    if(which!=="channel")Object.defineProperty(window,"localStorage",{
      get(){throw new DOMException("저장소를 사용할 수 없습니다.","SecurityError");},
    });
  },mode);
}

for(const mode of ["storage","channel"] as const){
  test((mode==="storage"?"저장소 접근":"채널 사용")+"이 제한된 환경에서도 다른 탭의 회원 화면을 비운다",async({page,context})=>{
    await restrict(context,mode);
    await install(context);
    await open(page);
    await expect(title(page)).toBeVisible();
    const other=await context.newPage();
    await open(other);
    await expect(title(other)).toBeVisible();
    await other.getByRole("button",{name:"로그아웃",exact:true}).click();
    await other.getByRole("dialog").getByRole("button",{name:"로그아웃",exact:true}).click();
    await expect(login(other)).toBeVisible();
    await page.bringToFront();
    await expect(login(page)).toBeVisible();
    await expect(title(page)).toHaveCount(0);
  });
}

test("탭 간 통신을 사용할 수 없을 때는 활성 창으로 돌아오면 서버에서 먼저 확인한다",async({page,context})=>{
  await restrict(context,"both");
  await install(context);
  await open(page);
  await expect(title(page)).toBeVisible();
  let release!:()=>void;
  const gate=new Promise<void>(done=>{release=done;});
  await page.route(me,async route=>{
    await gate;
    await route.fulfill({status:401,json:{detail:"회원으로 다시 로그인해 주세요."}});
  });
  try{
    await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
    await expect(page.locator(mask)).toHaveCount(1);
    await expect(title(page)).not.toBeVisible();
  }finally{release();}
  await expect(login(page)).toBeVisible();
});

test("탭 간 재확인은 회원 세션만 확인하고 잘못된 메시지와 관리자 로그아웃은 무시한다",async({page,context})=>{
  const profile=await install(context);
  let count=0;
  await page.route(me,r=>{count++;return r.fulfill({json:profile});});
  await open(page);
  await expect(title(page)).toBeVisible();
  const ack=page.waitForResponse(me);
  await page.evaluate(()=>{
    const admin=new BroadcastChannel("mvpass-v1:session:admin");
    const member=new BroadcastChannel("mvpass-v1:session:member");
    admin.postMessage("close");
    member.postMessage({action:"close"});
    member.postMessage("check");
    admin.close();
    member.close();
  });
  await ack;
  await expect(title(page)).toBeVisible();
  await expect(page.locator(mask)).toHaveCount(0);
  expect(count).toBe(1);
});
