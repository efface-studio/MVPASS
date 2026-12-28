import {expect, test, type Page} from "@playwright/test";
import {randomBytes} from "node:crypto";

const byName=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const profile={name:"테스트 회원",site:"가상 도서관",csrf:randomBytes(16).toString("hex"),qr:false,kinds:[],expires_at:Math.floor(Date.now()/1000)+3600};

test("휴대전화에서 기관이 허용한 로그인만 표시하고 기존 회원이 연결 후 해제한다",async({page})=>{
  await page.setViewportSize({width:360,height:770});
  const ticket=randomBytes(32).toString("base64url");
  const proof=randomBytes(32).toString("base64url");
  const password=randomBytes(16).toString("hex");
  let signedIn=false;
  let linked=false;
  let redeemed=0;
  const home={member:true,name:"테스트 도서관",slug:"test",sites:[]};
  await page.route("**/v1/member/**",async route=>{
    const r=route.request();
    const path=new URL(r.url()).pathname.slice("/v1/member/".length);
    const ok=(json:unknown)=>route.fulfill({json});
    if(path==="home")return ok({home,session:signedIn?profile:null});
    if(path==="oauth")return ok({enabled:["naver","google"],linked:linked?["naver"]:[]});
    if(path==="oauth/complete"){
      redeemed++;
      expect(r.postDataJSON().ticket===ticket).toBe(true);
      return ok({state:"connect",ticket:proof,provider:"naver",signed_in:false,auto_login:false});
    }
    if(path==="oauth/connect"){
      const body=r.postDataJSON();
      expect(body.auto_login).toBe(false);
      expect(body.ticket===proof && body.consent==="member-social-v1" && body.login==="example" && body.password===password).toBe(true);
      signedIn=linked=true;
      return ok(profile);
    }
    if(path==="oauth/naver/remove"){
      expect(r.headers()["x-csrf"]===profile.csrf && r.postDataJSON().password===password).toBe(true);
      linked=false;
      return ok({...profile,csrf:randomBytes(16).toString("hex")});
    }
    if(path.startsWith("applications"))return ok({items:[],total:0});
    return route.fallback();
  });
  await page.goto("/member");
  await expect(byName(page,"네이버로 로그인")).toBeVisible();
  await expect(byName(page,"Google로 로그인")).toBeVisible();
  await expect(byName(page,"카카오로 로그인")).toHaveCount(0);
  await page.goto("/member?org=test#oauth="+ticket);
  await expect(page.getByRole("heading",{name:"네이버 계정 연결"})).toBeVisible();
  await expect(page.getByRole("checkbox",{name:"자동 로그인"})).not.toBeChecked();
  expect(new URL(page.url()).hash).toBe("");
  expect(redeemed).toBe(1);
  await page.getByLabel("아이디",{exact:true}).fill("example");
  await page.getByLabel("비밀번호",{exact:true}).fill(password);
  await page.getByRole("checkbox",{name:/계정 연결에 동의/}).check();
  await byName(page,"확인하고 연결하기").click();
  await byName(page,"간편 로그인 관리").click();
  await page.getByRole("button",{name:/네이버.*연결 해제/}).click();
  const modal=page.getByRole("dialog");
  await modal.getByLabel("비밀번호",{exact:true}).fill(password);
  await modal.getByRole("button",{name:"연결 해제",exact:true}).click();
  await expect(modal).toHaveCount(0);
  await byName(page,"간편 로그인 관리").click();
  await expect(page.getByRole("button",{name:/네이버.*연결하기/})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("운영자 키 입력은 공통 설정 한 곳에만 있고 기관별 기능은 개별 선택한다",async({page})=>{
  const username=process.env.FP_TEST_CONTROL_LOGIN,key=process.env.FP_TEST_CONTROL_PASSWORD;
  test.skip(!username?.startsWith("browser-")||!key,"격리된 운영자 테스트 DB 필요");
  if(!username||!key)return;
  await page.goto("/operator");
  await page.getByLabel("운영자 아이디").fill(username);
  await page.getByLabel("비밀번호").fill(key);
  await byName(page,"로그인").click();
  await page.getByRole("link",{name:"간편 로그인",exact:true}).first().click();
  await expect(page.getByRole("heading",{name:"카카오 로그인"})).toBeVisible();
  await expect(page.locator(".op-client")).toHaveCount(3);
  await page.setViewportSize({width:375,height:760});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.locator(".op-client").first().getByRole("button",{name:/키 (등록|교체)/}).click();
  const modal=page.getByRole("dialog");
  await expect(modal.getByLabel("Client Secret")).toHaveAttribute("type","password");
  await expect(modal.getByLabel("Client Secret")).toHaveValue("");
  await modal.getByRole("button",{name:"취소"}).click();
  await page.setViewportSize({width:1360,height:860});
  await page.goto("/operator#new");
  const naver=page.getByRole("checkbox",{name:"네이버 로그인",exact:true});
  const kakao=page.getByRole("checkbox",{name:"카카오 로그인",exact:true});
  const google=page.getByRole("checkbox",{name:"Google 로그인",exact:true});
  await expect(naver).not.toBeChecked();
  await naver.check();
  await google.check();
  await expect(kakao).not.toBeChecked();
  await expect(page.getByLabel("Client Secret")).toHaveCount(0);
  await page.getByRole("checkbox",{name:"회원 웹 가입·로그인",exact:true}).uncheck();
  await expect(google).not.toBeChecked();
  await expect(naver).not.toBeChecked();
});

test("시설 회원가입은 지점별 질문과 동의 단계를 마친 뒤에만 간편 로그인 연결을 신청한다",async({page})=>{
  await page.setViewportSize({width:320,height:700});
  const ticket=randomBytes(32).toString("base64url"),proof=randomBytes(32).toString("base64url");
  const password=randomBytes(10).toString("hex");
  const sites=["본관","분관"].map((name,i)=>({
    id:"site"+i,name,location:"",member_profile:true,area:"중구",
    pending_days:7,guardian_age:14,today:"2026-12-24"
  }));
  const posts:string[]=[];
  const home={member:true,signup:true,name:"청소년센터",slug:"test",sites:[]};
  await page.route("**/v1/member/**",async route=>{
    const request=route.request();
    const path=new URL(request.url()).pathname.slice("/v1/member/".length);
    const ok=(json:unknown)=>route.fulfill({json});
    if(path==="home")return ok({home,session:null});
    if(path==="oauth")return ok({enabled:["kakao"],linked:[]});
    if(path==="oauth/complete")return ok({state:"connect",ticket:proof,provider:"kakao",signed_in:false});
    if(request.method()==="POST")posts.push(path);
    if(path==="signup")return ok(sites);
    if(path.startsWith("signup/"))return ok({revision:3,fields:[{
      key:"f_interest",kind:"text",label:path==="signup/site0"?"가입 경로":"관심 분야",visible:true,required:true,options:[]
    }]});
    if(path==="oauth/register"){
      const value=request.postDataJSON(),data=value.signup;
      expect(value.ticket===proof && value.consent==="member-social-v1" && data.password===password).toBe(true);
      expect(data.site_id).toBe("site1");
      expect(data.form).toEqual({revision:3,answers:{f_interest:"음악"}});
      expect(data.center).toMatchObject({birth:"2012-12-25",consent:"guardian",guardian:{name:"보호자",relationship:"부모",agreed:true}});
      return ok({state:"pending"});
    }
    return route.fallback();
  });
  await page.goto("/member?org=test#oauth="+ticket);
  await expect(page.getByRole("heading",{name:"카카오 계정 연결"})).toBeVisible();
  await byName(page,"회원가입").click();
  const input=(name:string)=>page.locator("input[name="+name+"]");
  const next=byName(page,"다음");
  await input("login").fill(password.toUpperCase());
  await input("password").fill(password);
  await input("repeat").fill(password);
  await next.click();
  await expect(input("password")).toBeFocused();
  await input("login").fill("member");
  await input("password").fill(password);
  await input("repeat").fill(password);
  await next.click();
  await page.getByLabel("가입 경로").fill("친구 추천");
  await byName(page,"이전").click();
  await byName(page,"가입 지점 · 본관").click();
  await page.getByRole("option",{name:"분관"}).click();
  await expect(byName(page,"가입 지점 · 분관")).toBeVisible();
  await next.click();
  await expect(page.getByLabel("관심 분야")).toHaveValue("");
  await input("name").fill("이용자");
  await input("birth").fill("20121224");
  await expect(page.getByText(/본인이 동의하면/)).toBeVisible();
  await input("birth").fill("20121225");
  await page.locator("input[name=gender]").first().check();
  await page.locator("input[name=resident]").first().check();
  await next.click();
  await expect(page.getByLabel("관심 분야")).toBeFocused();
  await page.getByLabel("관심 분야").fill("음악");
  await input("name").fill("1234");
  await next.click();
  await expect(input("name")).toBeFocused();
  await input("name").fill("이용자");
  await next.click();
  await input("guardian").fill("123");
  await input("relation").fill("부모1");
  await input("agreed").check();
  const account=page.getByRole("checkbox",{name:/카카오 계정 연결/});
  await account.check();
  await byName(page,"동의하고 가입하기").click();
  await expect(input("guardian")).toBeFocused();
  await input("guardian").fill("보호자");
  await byName(page,"동의하고 가입하기").click();
  await expect(input("relation")).toBeFocused();
  await input("relation").fill("부모");
  await account.uncheck();
  await byName(page,"동의하고 가입하기").click();
  await expect(account).toBeFocused();
  expect(posts).toEqual([]);
  await account.check();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await byName(page,"동의하고 가입하기").click();
  await expect(page.getByText(/7일 이내에/)).toBeVisible();
  expect(posts).toEqual(["oauth/register"]);
});
