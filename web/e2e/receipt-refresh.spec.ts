import {expect,test,type Page,type Route} from "@playwright/test";
import {randomUUID} from "node:crypto";
import {consentVersion,type Receipt} from "../src/lib/applications";

const at=Date.parse("2028-04-12T12:00:00+09:00")/1000;
const date=(seconds=at)=>new Date(seconds*1000).toUTCString();
const site="b".repeat(32)+"."+"c".repeat(32)+"."+"f".repeat(64);
const link="/apply#"+site+"/"+"1".repeat(64);
const event:Receipt={
  id:randomUUID(),kind:"visitor",state:"approved",event_name:"봄 음악회",event_location:"강당",
  event_id:randomUUID(),resource_name:null,quantity:1,starts:at-600,ends:at+120,
  submitted_at:at-900,updated_at:at-900,finished_at:null,started_at:null,
};
const catalog={name:"본관",organization:"문화센터",consent:consentVersion,retention_days:30,
  kinds:["visitor"],forms:{},resources:[],events:[]};
const announced={...catalog,events:[{id:event.event_id,name:event.event_name,location:event.event_location,
    starts:event.starts,ends:event.ends,units:12,registered:0,waiting:0,wait_limit:0,revision:1,fields:[],
    name_rule:"hidden",phone_rule:"hidden",photo:null}]};
const btn=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const area=(page:Page)=>page.getByRole("main");

test("신청 상태 재확인 중에도 취소 버튼의 터치 위치를 유지한다", async ({page}) => {
  await page.setViewportSize({width:360,height:764});
  await page.clock.install({time:new Date(at*1000)});
  const gate = Promise.withResolvers<void>();
  let reads = 0;
  await page.route("**/v1/apply/catalog", r => r.fulfill({json:catalog, headers:{date:date()}}));
  await page.route("**/v1/apply/receipt", async r => {
    if (++reads === 2) await gate.promise;
    await r.fulfill({json:event, headers:{date:date()}});
  });
  await page.goto(link);
  const cancel = btn(page,"신청 취소");
  const refresh = btn(page,"신청 상태 새로고침");
  await expect(cancel).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const top = () => cancel.evaluate(el => el.getBoundingClientRect().top + window.scrollY);
  const position = await top();
  await refresh.click();
  try {
    await expect(refresh).toBeDisabled();
    await expect(page.locator(".receipt").getByRole("status")).toContainText("확인하고");
    expect(Math.abs(await top() - position)).toBeLessThan(1);
  } finally {
    gate.resolve();
  }
  await expect(refresh).toBeEnabled();
  expect(Math.abs(await top() - position)).toBeLessThan(1);
  await cancel.click();
  await expect(page.getByRole("dialog", {name:"신청을 취소할까요?"})).toBeVisible();
});

for(const action of ["catalog","receipt","refresh"]){
  test("비회원 "+action+" 지연 후 주소와 조회 대상을 유지한 채 한 번만 재시도한다",async({page})=>{
    const held:Route[]=[],seen:string[]=[];
    await page.setViewportSize({width:320,height:632});
    await page.clock.install({time:new Date(at*1000)});
    await page.route("**/v1/**",r=>{
      const path=new URL(r.request().url()).pathname.slice(10);
      seen.push(path);
      const count=seen.filter(x=>x===path).length;
      if((path===action&&count===1)||(path==="receipt"&&action==="refresh"&&count===2)){held.push(r);return;}
      if(path!=="catalog"&&path!=="receipt")return r.abort();
      return r.fulfill({json:path==="catalog"?catalog:event,headers:{date:date()}});
    });
    await page.goto(link);
    const refresh=btn(page,"신청 상태 새로고침");
    if(action==="refresh")await refresh.click();
    await expect.poll(()=>held.length).toBe(1);
    if(action==="refresh")await expect(refresh).toBeDisabled();
    await page.clock.fastForward(12100);
    await expect(area(page).getByRole("alert")).toContainText("응답이 늦어지고 있어요");
    expect(seen).toEqual(action==="catalog"?["catalog"]:action==="receipt"?["catalog","receipt"]:["catalog","receipt","receipt"]);
    if(action==="refresh")await expect(page.locator(".receipt")).toContainText("봄 음악회");
    await Promise.all(held.map(route=>route.abort()));
    const previous=await page.evaluate(()=>performance.timeOrigin);
    await btn(page,"다시 시도").press("Enter");
    await expect(area(page).getByRole("alert")).toHaveCount(0);
    await expect(page.locator(".receipt")).toContainText("봄 음악회");
    await expect(refresh).toBeEnabled();
    expect(await page.evaluate(()=>performance.timeOrigin)).toBe(previous);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(await page.evaluate(expected=>location.pathname+location.hash===expected,link)).toBe(true);
    expect(seen).toEqual(action==="catalog"?["catalog","catalog","receipt"]:
      action==="receipt"?["catalog","receipt","receipt"]:["catalog","receipt","receipt","receipt"]);
  });
}

test("신청 확인 주소를 바꾼 뒤 이전 조회 결과와 잘못된 응답을 노출하지 않는다",async({page})=>{
  const old:Route[]=[];
  let tries=0;
  await page.route("**/v1/apply/catalog",r=>r.fulfill({json:catalog,headers:{date:date()}}));
  await page.route("**/v1/apply/receipt",r=>{
    if(r.request().postDataJSON().nonce==="1".repeat(64)){old.push(r);return;}
    if(!tries++)return r.fulfill({body:"PRIVATE_RESPONSE",contentType:"application/json"});
    return r.fulfill({json:{...event,event_name:"다음 행사"}});
  });
  await page.goto(link);
  await expect.poll(()=>old.length).toBe(1);
  await page.evaluate(()=>{location.hash=location.hash.split("/")[0]+"/"+"2".repeat(64);});
  await expect(area(page).getByRole("alert")).toContainText("정보를 불러오지 못했어요");
  await expect(area(page)).not.toContainText("PRIVATE_RESPONSE");
  await btn(page,"다시 시도").click();
  await expect(area(page)).toContainText("다음 행사");
  await Promise.all(old.map(route=>route.fulfill({json:event})));
  await expect(area(page)).not.toContainText("봄 음악회");
  expect(tries).toBe(2);
});

async function history(page:Page,load:(route:Route,params:URLSearchParams)=>Promise<void>){
  const unexpected:string[]=[];
  await page.setViewportSize({width:390,height:844});
  await page.clock.install({time:new Date((at-3600)*1000)});
  const home={member:true,name:"문화센터",sites:[],slug:"sample",signup:false};
  const user={name:"신청자",site:catalog.name,qr:false,clubs:false,csrf:randomUUID(),kinds:[],history_kinds:["room","visitor","item"]};
  await page.route("**/v1/**",route=>{
    const url=new URL(route.request().url());
    const path=url.pathname.slice(4);
    const data:Record<string,unknown>={"member/home":{home,session:user},"member/me":user,"member/promotions":{items:[]},"member/oauth":{enabled:[],linked:[]}};
    if(path==="member/applications")return load(route,url.searchParams);
    if(!(path in data)){unexpected.push(path);return route.abort();}
    return route.fulfill({json:data[path],headers:{date:date()}});
  });
  await page.goto("/member");
  await btn(page,"검색·필터").click();
  await page.getByRole("searchbox").fill("음악회");
  await expect.poll(()=>page.locator(".history-entry").count()).toBeGreaterThan(0);
  await btn(page,"진행 중").click();
  return unexpected;
}

test("진행 중인 행사가 끝나면 검색 조건을 유지하고 만료된 항목만 뺀다",async({page})=>{
  const requests:string[]=[];
  const next={...event,id:randomUUID(),event_name:"여름 음악회",starts:at+3600,ends:at+7200};
  let elapsed=false;
  const unexpected=await history(page,(r,p)=>{
    if(p.get("group")==="open"&&p.get("search")==="음악회")requests.push(p.toString());
    return r.fulfill({json:{items:elapsed?[next]:[event,next],total:elapsed?1:2}});
  });
  await expect.poll(()=>requests.length).toBe(1);
  await expect(page.locator(".history-entry")).toHaveCount(2);
  elapsed=true;
  await page.clock.fastForward(121000);
  await expect(page.locator(".history-entry")).toHaveCount(1);
  await expect(page.locator(".history-entry")).toContainText(next.event_name);
  await expect(btn(page,"진행 중")).toHaveAttribute("aria-pressed","true");
  await expect(page.getByRole("searchbox")).toHaveValue("음악회");
  await expect.poll(()=>requests.length).toBe(2);
  expect(requests[0]).toBe(requests[1]);
  expect(unexpected).toEqual([]);
});

test("마지막 페이지에서 한 건이 사라져도 전체 내역으로 되돌리지 않는다",async({page})=>{
  let empty=false;
  const reads:string[]=[];
  const unexpected=await history(page,(r,p)=>{
    const second=p.get("offset")==="20";
    const items=second?empty?[]:[{...event,event_name:"마지막 음악회"}]:[event];
    if(p.get("group")==="open"&&p.get("search")==="음악회")reads.push(p.get("offset")??"");
    return r.fulfill({json:{items,total:empty?(second?0:20):21}});
  });
  await expect.poll(()=>reads.length).toBe(1);
  await btn(page,"다음 페이지").click();
  await expect(page.locator(".history-entry")).toContainText("마지막 음악회");
  empty=true;
  await btn(page,"신청 내역 새로고침").click();
  await expect(page.locator(".history-entry")).toContainText("봄 음악회");
  await expect(btn(page,"진행 중")).toHaveAttribute("aria-pressed","true");
  await expect(page.getByRole("searchbox")).toHaveValue("음악회");
  expect(reads).toEqual(["0","20","20","0"]);
  expect(unexpected).toEqual([]);
});

test("접수와 취소 후 조회만 실패한 경우 제출이나 취소를 반복하지 않는다",async({page})=>{
  let created=0,canceled=0,reads=0,lists=0;
  const unexpected:string[]=[];
  let receipt="";
  await page.clock.install({time:new Date(at*1000)});
  await page.route("**/v1/**",route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname.slice(4);
    if(path==="apply/catalog"){
      lists++;
      return route.fulfill({json:lists===1?announced:catalog,headers:{date:date()}});
    }
    if(path==="apply/submit"){
      created++;
      receipt=req.postDataJSON().nonce;
      return route.fulfill({json:event});
    }
    if(!receipt||req.postDataJSON().nonce!==receipt)unexpected.push("wrong receipt");
    if(path==="apply/cancel")canceled++;
    else if(path==="apply/receipt"){
      if(++reads%2===1)return route.abort("connectionreset");
    }else{unexpected.push(path);return route.abort();}
    return route.fulfill({json:canceled?{...event,state:"canceled"}:event});
  });
  await page.goto("/apply#"+site);
  await btn(page,"참여 행사").click();
  await page.getByRole("option",{name:/봄 음악회/}).click();
  await page.locator('input[name="agree"]').check();
  await btn(page,"참가 신청").click();
  for(const cancel of [false,true]){
    if(cancel){
      await btn(page,"신청 취소").click();
      await page.getByRole("dialog").getByRole("button",{name:"신청 취소",exact:true}).click();
    }
    await expect(area(page).getByRole("alert")).toContainText("마지막으로 확인한 내역");
    await expect(page.locator(".receipt h2")).toContainText(cancel?"취소":"신청 완료");
    await btn(page,"다시 시도").click();
    await expect(area(page).getByRole("alert")).toHaveCount(0);
    await expect(btn(page,"신청 상태 새로고침")).toBeEnabled();
    await expect(page.locator(".receipt h2")).toContainText(cancel?"취소":"신청 완료");
  }
  await expect(btn(page,"신청 취소")).toHaveCount(0);
  await page.getByRole("link",{name:"다른 신청하기"}).click();
  await expect(area(page)).toContainText("현재 이 지점에서 신청할 수 있는 행사가 없습니다");
  expect({created,canceled,reads,lists,unexpected}).toEqual({created:1,canceled:1,reads:4,lists:2,unexpected:[]});
});

test("회수한 링크로 갱신하면 이전 내역과 취소 조작을 숨긴다",async({page})=>{
  let invalid=false;
  await page.route("**/v1/apply/catalog",r=>r.fulfill({json:catalog,headers:{date:date()}}));
  await page.route("**/v1/apply/receipt",r=>invalid?
    r.fulfill({status:404,json:{detail:"이 신청 링크는 사용할 수 없습니다."}}):r.fulfill({json:event}));
  await page.goto(link);
  await expect(btn(page,"신청 취소")).toBeVisible();
  invalid=true;
  await btn(page,"신청 상태 새로고침").click();
  await expect(area(page).getByRole("alert")).toContainText("이 신청 링크는");
  await expect(area(page)).not.toContainText("봄 음악회");
  await expect(btn(page,"신청 취소")).toHaveCount(0);
  await expect(btn(page,"신청 확인 주소 복사")).toHaveCount(0);
});

for(const path of ["cancel","adjust","change-slots"]){
  test("비회원 "+path+" 중 주소 회수 응답이 오면 창과 이전 신청 정보를 지운다",async({page})=>{
    const item:Receipt={...event,kind:"item",event_id:null,event_name:null,resource_id:randomUUID(),resource_name:"영상 장비",
      starts:at+3600,ends:at+7200,version:1,change_quantity:path==="adjust",change_time:path==="change-slots"};
    let calls=0,reads=0;
    const held:Route[]=[];
    await page.route("**/v1/apply/catalog",r=>r.fulfill({json:catalog,headers:{date:date()}}));
    await page.route("**/v1/apply/receipt",r=>{
      if(path==="cancel"&&++reads===2){held.push(r);return;}
      return r.fulfill({json:item});
    });
    await page.route("**/v1/apply/"+path,r=>{
      calls++;
      return r.fulfill({status:404,json:{detail:"이 신청 링크는 사용할 수 없습니다."}});
    });
    await page.goto(link);
    if(path==="cancel"){
      await btn(page,"신청 상태 새로고침").click();
      await expect.poll(()=>held.length).toBe(1);
    }
    const action=path==="cancel"?"신청 취소":"예약 변경";
    await btn(page,action).click();
    if(path!=="change-slots"){
      await page.getByRole("dialog").getByRole("button",{name:action,exact:true}).click();
    }
    await expect.poll(()=>calls).toBeGreaterThan(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(area(page).getByRole("alert")).toContainText("이 신청 링크는");
    await Promise.all(held.map(r=>r.fulfill({json:item})));
    await expect(page.locator("body")).not.toContainText("영상 장비");
    await expect(btn(page,"신청 확인 주소 복사")).toHaveCount(0);
    await btn(page,"다시 시도").click();
    await expect(area(page)).toContainText("영상 장비");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(calls).toBe(1);
  });
}

test("같은 경계 시각이 다시 와도 무한 요청하지 않고 대여 중인 물품은 남긴다",async({page})=>{
  const active={...event,id:randomUUID(),event_id:null,kind:"item",event_name:null,resource_name:"음악회 마이크",state:"in_use"};
  let reads=0;
  const unexpected=await history(page,(r,p)=>{
    if(p.get("group")==="open"&&p.has("search"))reads++;
    if(reads>2)return r.abort();
    return r.fulfill({json:{items:[event,active],total:2}});
  });
  await expect.poll(()=>reads).toBe(1);
  await expect(page.locator(".history-entry")).toHaveCount(2);
  await page.clock.fastForward(121000);
  await expect.poll(()=>reads).toBe(2);
  await page.clock.fastForward(20000);
  await expect(page.locator(".history-entry")).toHaveCount(1);
  await expect(page.locator(".history-entry")).toContainText("음악회 마이크");
  expect(reads).toBe(2);
  expect(unexpected).toEqual([]);
});

test("신청을 전송한 뒤 다른 확인 주소를 열면 늦게 끝난 신청이 덮어쓰지 않는다",async({page})=>{
  const held:Route[]=[],reads:string[]=[];
  await page.clock.install({time:new Date(at*1000)});
  await page.route("**/v1/apply/catalog",r=>r.fulfill({json:announced,headers:{date:date()}}));
  await page.route("**/v1/apply/submit",r=>{held.push(r);});
  await page.route("**/v1/apply/receipt",r=>{
    reads.push(r.request().postDataJSON().nonce==="1".repeat(64)?"new":"other");
    return r.fulfill({json:{...event,event_name:"별도 조회 행사"}});
  });
  await page.goto("/apply#"+site);
  await btn(page,"참여 행사").click();
  await page.getByRole("option",{name:/봄 음악회/}).click();
  await page.locator('input[name="agree"]').check();
  await btn(page,"참가 신청").click();
  await expect.poll(()=>held.length).toBe(1);
  await page.evaluate(target=>{location.hash=target;},link.slice(6));
  await expect(area(page)).toContainText("별도 조회 행사");
  const done=page.waitForResponse("**/v1/apply/submit");
  await Promise.all(held.map(route=>route.fulfill({json:event})));
  await (await done).finished();
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await expect(area(page)).toContainText("별도 조회 행사");
  expect(await page.evaluate(expected=>location.pathname+location.hash===expected,link)).toBe(true);
  expect(reads).toEqual(["new"]);
});
