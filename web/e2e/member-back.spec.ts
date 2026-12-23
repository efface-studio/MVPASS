import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const heading=(page:Page,name:string)=>page.getByRole("heading",{name,exact:true});
const field=(page:Page,name:string)=>page.locator('input[name="'+name+'"]');

async function install(page:Page,center=false){
  await page.setViewportSize({width:390,height:844});
  const posts:string[]=[];
  const site={id:"siteA",name:"본관",location:"",member_profile:true,area:"중구",
    guardian_age:14,pending_days:7,today:"2026-12-24"};
  await page.route("**/v1/tenant/home",r=>r.fulfill({json:{
    name:"회원 시험 기관",slug:"sample",signup:true,member:true,sites:[],
    modules:center?["facility_home","member_profile"]:[],
  }}));
  await page.route("**/v1/member/**",async route=>{
    const path=new URL(route.request().url()).pathname.slice("/v1/member/".length);
    const send=(json:unknown)=>route.fulfill({json});
    if(route.request().method()==="POST"){
      posts.push(path);
      if(path==="signup")return send({state:"pending"});
      if(path==="recovery/password")return route.fulfill({status:204});
    }else {
      if(path==="session")return send(null);
      if(path==="oauth")return send({enabled:[],linked:[]});
      if(path==="signup")return send([site,{...site,id:"siteB",name:"분관"}]);
      if(path.startsWith("signup/"))return send({revision:1,fields:[]});
    }
    return route.fulfill({status:404});
  });
  await page.goto("/guide");
  await page.goto("/member");
  return posts;
}

async function account(page:Page){
  const password=randomBytes(14).toString("hex");
  await field(page,"login").fill("join-browser");
  await field(page,"password").fill(password);
  await field(page,"repeat").fill(password);
  await button(page,"다음").click();
  await expect(heading(page,"이용자 정보")).toBeFocused();
  return password;
}

async function person(page:Page){
  await field(page,"name").fill("테스트이용자");
  await field(page,"birth").fill("20160309");
  await field(page,"gender").first().check();
  await field(page,"resident").first().check();
  await button(page,"다음").click();
  await expect(heading(page,"동의 및 가입")).toBeFocused();
}

async function privateFields(page:Page,password:string){
  const visible=await page.evaluate(()=>JSON.stringify([history.state,location.href,localStorage,sessionStorage]));
  for(const secret of [password,"join-browser","테스트이용자","20160309","임시보호자"]){
    expect(visible.includes(secret)).toBe(false);
  }
}

for(const center of [false,true]){
  test((center?"기관 홈":"로그인")+"에서 계정 찾기 후 뒤로 가면 로그인으로 돌아온다",async({page})=>{
    const posts=await install(page,center);
    if(center)await button(page,"회원 로그인").click();
    await button(page,"아이디 찾기").click();
    await field(page,"code").fill("ABCDEFGH");
    await page.goBack();
    await expect(field(page,"login")).toBeVisible();
    await page.goForward();
    await expect(heading(page,"아이디 찾기")).toBeVisible();
    await expect(field(page,"code")).toHaveValue("");
    await button(page,"로그인으로").click();
    await expect(field(page,"login")).toBeVisible();
    await button(page,"비밀번호 재설정").click();
    await expect(field(page,"confirm")).toBeVisible();
    await page.goBack();
    await expect(field(page,"login")).toBeVisible();
    await page.goBack();
    if(center)await expect(button(page,"회원 로그인")).toBeVisible();
    else await expect(page).toHaveURL(/\/guide$/);
    expect(posts).toEqual([]);
  });
}

test("직접 가입과 단계 이동은 같은 폼에서만 유지하고 법정대리인 동의는 매번 다시 받는다",async({page})=>{
  const posts=await install(page,true);
  await button(page,"회원가입").click();
  const password=await account(page);
  await person(page);
  await field(page,"guardian").fill("임시보호자");
  await field(page,"agreed").check();
  await privateFields(page,password);
  await page.goBack();
  await expect(heading(page,"이용자 정보")).toBeFocused();
  await expect(field(page,"name")).toHaveValue("테스트이용자");
  await expect(field(page,"guardian")).toHaveCount(0);
  await page.goForward();
  await expect(heading(page,"동의 및 가입")).toBeVisible();
  await expect(field(page,"guardian")).toHaveValue("");
  await expect(field(page,"agreed")).not.toBeChecked();
  await button(page,"이전").click();
  await expect(heading(page,"이용자 정보")).toBeVisible();
  await page.goBack();
  await expect(heading(page,"계정 정보")).toBeVisible();
  await expect(field(page,"login")).toHaveValue("join-browser");
  await privateFields(page,password);
  await page.goBack();
  await expect(button(page,"회원 로그인")).toBeVisible();
  expect(posts).toEqual([]);
});

test("이전 단계의 입력이나 가입 지점을 바꾸면 앞으로 가기로 검증을 건너뛰지 못한다",async({page})=>{
  const posts=await install(page);
  await button(page,"회원가입").click();
  await account(page);
  await person(page);
  await page.goBack();
  await expect(field(page,"name")).toBeVisible();
  await field(page,"name").clear();
  await expect(field(page,"name")).toHaveValue("");
  await page.goForward();
  await expect(heading(page,"이용자 정보")).toBeVisible();
  await button(page,"다음").click();
  await expect(field(page,"name")).toBeFocused();
  await button(page,"이전").click();
  await button(page,"가입 지점 · 본관").click();
  await page.getByRole("option",{name:"분관"}).click();
  await expect(button(page,"가입 지점 · 분관")).toBeVisible();
  await page.goForward();
  await expect(heading(page,"계정 정보")).toBeVisible();
  await button(page,"다음").click();
  await expect(field(page,"name")).toHaveValue("");
  await expect(field(page,"birth")).toHaveValue("");
  expect(posts).toEqual([]);
});

for(const direct of [true,false]){
  test((direct?"기관 홈":"로그인")+"에서 가입 완료 후 방문 기록으로 가입 양식과 동의를 다시 열지 않는다",async({page})=>{
    const posts=await install(page,true);
    if(!direct)await button(page,"회원 로그인").click();
    await button(page,"회원가입").click();
    const password=await account(page);
    await person(page);
    await field(page,"guardian").fill("임시보호자");
    await field(page,"relation").fill("부모");
    await field(page,"agreed").check();
    await button(page,"동의하고 가입하기").click();
    await expect(page.getByText(/법정대리인 동의 확인을 기다리고/)).toBeVisible();
    await privateFields(page,password);
    await page.goBack();
    await expect(button(page,"회원 로그인")).toBeVisible();
    await page.goForward();
    await expect(field(page,"login")).toBeVisible();
    await expect(heading(page,"회원 로그인")).toBeVisible();
    await expect(field(page,"password")).toHaveValue("");
    await expect(field(page,"guardian")).toHaveCount(0);
    await expect(page.getByText(/법정대리인 동의 확인을 기다리고/)).toHaveCount(0);
    expect(posts).toEqual(["signup"]);
  });
}

async function reset(page:Page){
  const code=randomBytes(8).toString("hex").toUpperCase().replace(/[01]/g,"G");
  const next=randomBytes(14).toString("hex");
  await field(page,"code").fill(code);
  await field(page,"password").fill(next);
  await field(page,"confirm").fill(next);
  await button(page,"비밀번호 변경").click();
  return {code,next};
}

test("비밀번호 변경 후에는 뒤로 이동해도 일회용 코드와 비밀번호가 남지 않는다",async({page})=>{
  const posts=await install(page,true);
  await button(page,"회원 로그인").click();
  await button(page,"비밀번호 재설정").click();
  const {code,next}=await reset(page);
  await expect(page.getByText(/비밀번호가 변경되었습니다/)).toBeVisible();
  await privateFields(page,code);
  await privateFields(page,next);
  await page.goBack();
  await expect(button(page,"회원 로그인")).toBeVisible();
  await page.goForward();
  await expect(field(page,"login")).toBeVisible();
  await expect(heading(page,"회원 로그인")).toBeVisible();
  await expect(field(page,"password")).toHaveValue("");
  await expect(field(page,"code")).toHaveCount(0);
  expect(posts).toEqual(["recovery/password"]);
});

for(const resetPassword of [true,false]){
  test((resetPassword?"재설정":"가입")+" 요청 중 다른 화면으로 이동하면 늦은 응답이 작성 중인 화면을 덮지 않는다",async({page})=>{
    const posts=await install(page);
    const path=resetPassword?"recovery/password":"signup";
    const pending=Promise.withResolvers<void>();
    await page.route("**/v1/member/"+path,async route=>{
      if(route.request().method()==="POST")await pending.promise;
      return route.fallback();
    });
    const submitted=page.waitForRequest(req=>req.method()==="POST"&&req.url().endsWith("/"+path));
    if(resetPassword){
      await button(page,"비밀번호 재설정").click();
      await reset(page);
    }else{
      await button(page,"회원가입").click();
      await account(page);
      await person(page);
      await field(page,"guardian").fill("임시보호자");
      await field(page,"relation").fill("부모");
      await field(page,"agreed").check();
      await button(page,"동의하고 가입하기").click();
    }
    const request=await submitted;
    await page.evaluate(steps=>history.go(-steps),resetPassword?1:3);
    await expect(heading(page,"회원 로그인")).toBeVisible();
    await button(page,"아이디 찾기").click();
    await field(page,"code").fill("ABCD");
    pending.resolve();
    await (await request.response())?.finished();
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await expect(field(page,"code")).toHaveValue("ABCD");
    await expect(heading(page,"아이디 찾기")).toBeVisible();
    expect(posts).toEqual([path]);
  });
}
