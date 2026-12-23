import {randomUUID} from "node:crypto";
import {expect,test,type Page,type Route} from "@playwright/test";
import {consentVersion} from "../src/lib/applications";

const retry=(page:Page)=>page.getByRole("button",{name:"다시 시도",exact:true});
const site={id:randomUUID(),key:"test-site",name:"본관",location:""};
const policy={modules:["facility_home"],kinds:["room"]};
const home={...policy,slug:"sample",name:"문화센터",member:true,sites:[site]};
const room={id:randomUUID(),kind:"room",name:"연습실",units:10,photo:null};
const catalog={...policy,events:[],resources:[room],forms:{room:{fields:[]}},retention_days:30,consent:consentVersion};

for(const [name,endpoint] of [
  ["기관 정보와 로그인 상태","member/home"],
  ["공개 시설 목록","apply/catalog"],["회원 시설 목록","member/catalog"],
]){
  test(name+" 응답이 지연되면 다시 시도할 수 있고 다른 신청을 제출하지 않는다",async({page})=>{
    const signed=endpoint==="member/catalog";
    const member={...policy,name:"이용자",csrf:randomUUID(),site:site.name,site_id:site.id,qr:false,
      expires_at:Math.floor(Date.now()/1000)+3600};
    const pending:Route[]=[],seen:string[]=[],unexpected:string[]=[];
    await page.setViewportSize({width:320,height:640});
    await page.clock.install();
    let paused=true;
    await page.route("**/v1/**",route=>{
      const req=route.request(),path=new URL(req.url()).pathname.slice(4);
      seen.push(path);
      if(req.method()!==(path==="apply/catalog"?"POST":"GET"))unexpected.push(req.method()+" "+path);
      if(paused&&path===endpoint){pending.push(route);return;}
      if(path==="member/home")return route.fulfill({json:{home,session:signed?member:null}});
      if(path==="member/oauth")return route.fulfill({json:{enabled:[],linked:[]}});
      if(path===(signed?"member/catalog":"apply/catalog"))return route.fulfill({json:catalog});
      unexpected.push(path);
      return route.abort();
    });
    await page.goto("/member");
    await expect.poll(()=>pending.length).toBeGreaterThan(0);
    await page.clock.fastForward(12100);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("응답이 늦어지고 있어요");
    await expect(page.getByText(room.name,{exact:true})).toHaveCount(0);
    if(endpoint==="member/home")expect(seen).toEqual(["member/home"]);
    paused=false;
    await Promise.all(pending.map(route=>route.abort()));
    await retry(page).click();
    await expect(page.getByText(room.name,{exact:true})).toBeVisible();
    await expect(retry(page)).toHaveCount(0);
    expect(unexpected).toEqual([]);
    expect(seen.filter(path=>path==="member/session"||path==="tenant/home")).toEqual([]);
  });
}

test("기관별 요청은 지정한 기관으로만 보내고 회원 기능이 없으면 로그인 상태를 확인하지 않는다",async({page})=>{
  const slugs:(string|undefined)[]=[],others:string[]=[];
  await page.route("**/v1/**",route=>{
    const req=route.request();
    if(!req.url().endsWith("/member/home")){
      others.push(new URL(req.url()).pathname);
      return route.abort();
    }
    slugs.push(req.headers()["x-organization"]);
    return route.fulfill({json:{home:{name:home.name,slug:home.slug,sites:[site]},session:null}});
  });
  await page.goto("/member?org=sample");
  await expect(page.getByRole("link",{name:site.name})).toBeVisible();
  expect([...new Set(slugs)]).toEqual(["sample"]);
  expect(others).toEqual([]);
});

test("기관 조회 오류와 잘못된 응답에 내부 내용을 표시하지 않고 복구할 수 있다",async({page})=>{
  let failure=true;
  await page.route("**/v1/member/home",route=>failure?
    route.fulfill({body:"INTERNAL_DIAGNOSTIC",contentType:"application/json"}):
    route.fulfill({json:{home:{name:home.name,slug:home.slug,sites:[site]},session:null}}));
  await page.goto("/member");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("정보를 불러오지 못했어요");
  await expect(page.locator("body")).not.toContainText("INTERNAL_DIAGNOSTIC");
  failure=false;
  await retry(page).press("Enter");
  await expect(page.getByRole("link",{name:site.name})).toBeVisible();
});

test("두 번째 지점 목록을 불러오지 못해도 같은 지점에서 다시 시도한다",async({page})=>{
  const annex={...site,id:randomUUID(),name:"별관",key:"annex"};
  const branches:string[]=[];
  await page.setViewportSize({width:390,height:844});
  await page.route("**/v1/member/home",r=>r.fulfill({json:{home:{...home,member:false,sites:[site,annex]},session:null}}));
  await page.route("**/v1/apply/catalog",r=>{
    const key=r.request().postDataJSON().key;
    branches.push(key);
    if(key===annex.key&&branches.filter(s=>s===annex.key).length===1)return r.abort("connectionreset");
    return r.fulfill({json:{...catalog,resources:[{...room,name:(key===annex.key?annex:site).name+" 연습실"}]}});
  });
  await page.goto("/member");
  await expect(page.getByText("본관 연습실")).toBeVisible();
  await page.getByRole("button",{name:"이용 지점 · 본관"}).click();
  await page.getByRole("option",{name:annex.name}).click();
  await retry(page).click();
  await expect(page.getByText("별관 연습실")).toBeVisible({timeout:2700});
  await expect(page.getByRole("button",{name:"이용 지점 · 별관"})).toBeVisible();
  expect(branches).toEqual([site.key,annex.key,annex.key]);
});

test("가입 지점 조회에 실패해도 로그인으로 되돌리지 않고 가입 화면에서 다시 조회한다",async({page})=>{
  await page.route("**/v1/member/home",r=>r.fulfill({json:{home:{name:home.name,slug:home.slug,member:true,signup:true,sites:[]},session:null}}));
  await page.route("**/v1/member/oauth",r=>r.fulfill({json:{enabled:[],linked:[]}}));
  let paused=true;
  await page.route("**/v1/member/signup",r=>paused?r.abort("connectionreset"):r.fulfill({json:[site]}));
  await page.route("**/v1/member/signup/*",r=>r.fulfill({json:{fields:[],revision:1}}));
  await page.goto("/member");
  await page.getByRole("button",{name:"회원가입",exact:true}).click();
  await expect(retry(page)).toBeVisible();
  paused=false;
  await retry(page).click();
  await expect(page.locator('input[name="name"]')).toBeVisible({timeout:2700});
  await expect(page.getByRole("button",{name:"로그인",exact:true})).toHaveCount(0);
});

test("회원 세션이 불완전하면 비회원으로 간주하지 않고 목록 요청을 보류한다",async({page})=>{
  const seen:string[]=[];
  let attempts=0;
  await page.route("**/v1/**",route=>{
    const path=new URL(route.request().url()).pathname.slice(4);
    seen.push(path);
    if(path==="member/home"){
      attempts++;
      const session=attempts===1?undefined:attempts===2?{name:"비공개 회원"}:null;
      return route.fulfill({json:{home,session}});
    }
    if(path==="apply/catalog")return route.fulfill({json:catalog});
    return route.abort();
  });
  await page.goto("/member");
  for(let n=1;n<=2;n++){
    await expect(page.getByRole("main").getByRole("alert")).toContainText("로그인 상태를 확인하지 못했어요");
    await expect(page.locator("body")).not.toContainText("비공개 회원");
    expect(seen).toEqual(Array(n).fill("member/home"));
    await retry(page).click();
    await expect.poll(()=>attempts).toBe(n+1);
  }
  await expect(page.getByText(room.name,{exact:true})).toBeVisible();
  expect(seen).toEqual(["member/home","member/home","member/home","apply/catalog"]);
});
