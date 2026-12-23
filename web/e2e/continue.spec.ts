import {expect,test,type Page} from "@playwright/test";
import {randomBytes,randomUUID} from "node:crypto";
import {consentVersion} from "../src/lib/applications";
import {currentSelection,selectForLogin} from "../src/lib/memberSelection";

const room={id:randomUUID(),kind:"room" as const,name:"음악 연습실",photo:null,units:12,center:{category:"예술",max_hours:2}};
const item={id:randomUUID(),kind:"item",name:"녹음기",photo:null,units:5,
  conditions:{audience:"members",channels:["member"],instructions:"반납 시간을 지켜 주세요."}};
const key="mvpass.member.sample.selection";
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const heading=(page:Page,name:string)=>page.getByRole("heading",{name,exact:true});

async function center(page:Page,mode:"ready"|"different"|"closed"|"missing"|"disabled"="ready"){
  const site={name:"본관",location:"",id:randomUUID(),key:randomBytes(24).toString("base64url")};
  const policy={modules:["facility_home","facility_visit","member_profile"],kinds:["room","item"],
    operations:{area:"서울",guardian_age:14,same_day:true,release_minutes:10}};
  const catalog={...policy,forms:{room:{fields:[]},item:{fields:[]}},consent:consentVersion,events:[],
    resources:[room,item],retention_days:30};
  const member={...policy,site:mode==="different"?"별관":site.name,site_id:mode==="different"?randomUUID():site.id,
    name:"테스트 회원",clubs:false,qr:false,expires_at:Math.floor(Date.now()/1000)+3600,csrf:randomUUID(),
    kinds:mode==="disabled"?["room"]:policy.kinds};
  const ticket=randomBytes(32).toString("base64url");
  let active=false;
  const errors:string[]=[];
  page.on("pageerror",error=>errors.push(error.name));
  await page.setViewportSize({width:360,height:780});
  await page.route("**/v1/tenant/home",route=>route.fulfill({json:{
    ...policy,slug:"sample",name:"테스트 센터",signup:false,member:true,sites:[site],
  }}));
  await page.route("**/v1/apply/catalog",route=>route.fulfill({json:catalog}));
  await page.route("**/v1/member/**",route=>{
    const path=new URL(route.request().url()).pathname.slice("/v1/member/".length);
    const send=(json:unknown)=>route.fulfill({json});
    if(path==="session")return send(active?member:null);
    if(path==="oauth")return send({enabled:["naver"],linked:[]});
    if(path==="oauth/naver/start")return send({url:"https://nid.naver.com/example"});
    if(path==="oauth/complete"){
      expect(route.request().postDataJSON().ticket===ticket).toBe(true);
      active=true;
      return send({state:"active",member});
    }
    if(path==="login"){active=true;return send(member);}
    if(path==="logout"){active=false;return send({});}
    if(path==="catalog")return send({...catalog,kinds:member.kinds,
      resources:mode==="missing"||mode==="disabled"?[room]:[room,{...item,rental_closed:mode==="closed"}]});
    if(path==="profile")return send({state:"pending"});
    errors.push(path);
    return route.abort();
  });
  await page.goto("/member");
  return {site,ticket,errors};
}

async function select(page:Page,kind:"room"|"item"){
  if(kind==="item")await button(page,"물품 대여").click();
  await page.getByRole("button",{name:kind==="room"?/음악 연습실/:/녹음기/}).click();
  await button(page,kind==="room"?"공간 예약하기":"물품 대여하기").click();
  const dialog=page.getByRole("dialog");
  await expect(dialog.getByText("회원가입")).toHaveCount(0);
  await dialog.getByRole("button",{name:"로그인"}).click();
  await expect(page.getByText(/로그인 후 선택한/)).toBeVisible();
}

async function login(page:Page){
  await page.locator("input[name=login]").fill("qa-member");
  await page.locator("input[name=password]").fill(randomBytes(16).toString("hex"));
  await button(page,"로그인").click();
  await expect(page.getByRole("navigation",{name:"회원 서비스"})).toBeVisible();
}

test("공간 선택을 이어가되 보호자 확인 전에는 예약하지 못한다",async({page})=>{
  const {errors}=await center(page);
  const guide=page.locator(".portal-guide summary");
  await guide.click();
  await expect(guide).toHaveCSS("content","none",{pseudo:"before"});
  await select(page,"room");
  expect(await page.evaluate(k=>sessionStorage.getItem(k),key)).toBeNull();
  await login(page);
  await expect(heading(page,room.name)).toBeFocused();
  await expect(page.getByText(/법정대리인 동의 확인이 끝나면/)).toBeVisible();
  await expect(button(page,"시작 시간")).toHaveCount(0);
  await page.goBack();
  const roomButton=page.getByRole("button",{name:/음악 연습실/});
  await expect(roomButton).toBeFocused();
  await expect(roomButton).toBeInViewport();
  expect(errors).toEqual([]);
});

test("회원 전용 물품을 간편 로그인 후 한 번만 다시 연다",async({page})=>{
  const {site,ticket,errors}=await center(page);
  const callback=page.url()+"#oauth="+ticket;
  // WebKit cannot fulfill a mocked 302. Use a same-tab provider consent page.
  await page.route("https://nid.naver.com/**",route=>route.fulfill({
    contentType:"text/html; charset=utf-8",
    body:'<a rel="noreferrer" href="'+callback+'">시험 계정으로 계속</a>',
  }));
  await select(page,"item");
  await button(page,"네이버로 로그인").click();
  await page.getByRole("link",{name:"시험 계정으로 계속"}).click();
  await expect(heading(page,item.name)).toBeFocused();
  await expect(page.locator("input[name=resource_id]")).toHaveValue(item.id);
  expect(await page.evaluate(k=>sessionStorage.getItem(k),key)).toBeNull();
  const navigation=await page.evaluate(()=>JSON.stringify(history.state)+location.href);
  for(const value of [ticket,site.id,site.key,item.id])expect(navigation.includes(value)).toBe(false);
  await button(page,"로그아웃").click();
  await page.getByRole("dialog").getByRole("button",{name:"로그아웃",exact:true}).click();
  await button(page,"회원 로그인").click();
  await login(page);
  await expect(page.getByRole("button",{name:/음악 연습실/})).toBeVisible();
  await expect(heading(page,item.name)).toHaveCount(0);
  expect(errors).toEqual([]);
});

for(const [mode,notice] of [
  ["different","선택한 곳과 가입한 지점이 달라요"],
  ["disabled","선택한 서비스의 신청을 받지 않아요"],
  ["missing","지금은 선택한 항목을 신청할 수 없어요"],
  ["closed","현재 이 경로에서 신청을 받지 않습니다"],
] as const){
  test("회원 카탈로그 재검증으로 물품 접근 제한 · "+mode,async({page})=>{
    const {errors}=await center(page,mode);
    await select(page,"item");
    await login(page);
    await expect(page.getByRole("status").filter({hasText:notice})).toBeVisible();
    await expect(heading(page,item.name)).toHaveCount(0);
    await expect(page.locator("input[name=resource_id]")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test("예약 경로를 취소하고 일반 로그인한 경우 직전 물품을 다시 열지 않는다",async({page})=>{
  const {errors}=await center(page);
  await select(page,"item");
  await button(page,"홈으로").click();
  await button(page,"회원 로그인").click();
  await expect(page.getByText(/로그인 후 선택한/)).toHaveCount(0);
  await login(page);
  await expect(page.getByRole("button",{name:/음악 연습실/})).toBeVisible();
  await expect(heading(page,item.name)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("간편 로그인 취소 시 돌아올 경로를 지우고 다른 기관의 경로에 손대지 않는다",async({page})=>{
  const {site,ticket,errors}=await center(page);
  await expect(page.getByRole("button",{name:/음악 연습실/})).toBeVisible();
  const choice=selectForLogin(site.id,room);
  const other=key.replace("sample","other");
  await page.evaluate(({key,other,choice})=>{
    for(const storageKey of [key,other])sessionStorage.setItem(storageKey,JSON.stringify(choice));
  },{key,other,choice});
  await page.goto("/member?test=cancel#oauth=cancelled");
  await expect(page.getByText("간편 로그인을 취소했습니다.")).toBeVisible();
  await expect(page.getByRole("button",{name:/음악 연습실/})).toBeVisible();
  expect(await page.evaluate(k=>sessionStorage.getItem(k),key)).toBeNull();
  expect(await page.evaluate(k=>sessionStorage.getItem(k),other)).toBe(JSON.stringify(choice));
  await page.goto("/member?test=finish#oauth="+ticket);
  await expect(page.getByRole("navigation",{name:"회원 서비스"})).toBeVisible();
  await expect(page.getByRole("button",{name:/음악 연습실/})).toBeVisible();
  await expect(heading(page,room.name)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("만료되었거나 변조된 경로를 무시하고 필요한 식별값만 읽는다",()=>{
  const choice=selectForLogin(randomUUID(),room);
  expect(choice).toBeDefined();
  expect(currentSelection({...choice,extra:"extra"})).toEqual(choice);
  for(const patch of [{kind:"visitor"},{site:null},{id:"../secret"},{id:"x".repeat(65)},
    {until:Date.now()-1},{until:Date.now()+610_000},{until:Infinity}]){
    expect(currentSelection({...choice,...patch})).toBeUndefined();
  }
});
