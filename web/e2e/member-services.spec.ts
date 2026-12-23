import {expect,test,type Page} from "@playwright/test";
import {randomUUID} from "node:crypto";
import {consentVersion,type Kind} from "../src/lib/applications";

const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const room={id:randomUUID(),name:"댄스 연습실",kind:"room",units:8,photo:null};
const item={id:randomUUID(),name:"무선 마이크",kind:"item",units:3,photo:null};
type Plan={kinds:Kind[];history?:Kind[];center:boolean;qr:boolean;itemTitle:string};

async function install(page:Page,overrides:Partial<Plan>={}){
  const site=randomUUID();
  const account={name:"이용자",csrf:randomUUID(),site:"본관",clubs:false,expires_at:Math.floor(Date.now()/1000)+3600};
  const plan:Plan={center:true,kinds:["room","item"],qr:true,itemTitle:"물품 대여",...overrides};
  const settings=()=>plan.center?{
    site_id:site,modules:["facility_home"],operations:{equipment_title:plan.itemTitle,room_title:"공간 예약"},
  }:{};
  let catalogs=0;
  const errors:string[]=[];
  page.on("pageerror",e=>errors.push(e.name));
  await page.setViewportSize({width:360,height:780});
  const home=()=>({
    ...settings(),slug:"sample",member:true,signup:false,name:"체험관",sites:[],
  });
  await page.route("**/v1/member/**",route=>{
    const path=new URL(route.request().url()).pathname.slice("/v1/member/".length);
    const send=(json:unknown)=>route.fulfill({json});
    if(path==="home"||path==="me"){
      const session={...account,...settings(),kinds:plan.kinds,history_kinds:plan.history??plan.kinds,qr:plan.qr};
      return send(path==="home"?{home:home(),session}:session);
    }
    if(path==="oauth")return send({enabled:[],linked:[]});
    if(path==="catalog"){
      catalogs++;
      const resources=[room,item].filter(entry=>plan.kinds.some(key=>key===entry.kind));
      return send({...settings(),kinds:plan.kinds,events:[],resources,
        forms:Object.fromEntries(plan.kinds.map(kind=>[kind,{fields:[]}])),
        consent:consentVersion,retention_days:30});
    }
    if(path==="applications")return send({items:[],total:0});
    errors.push(path);
    return route.abort();
  });
  await page.goto("/member");
  await expect(page.getByRole("heading",{name:"이용자님"})).toBeVisible();
  async function resume(changes:Partial<Plan>){
    Object.assign(plan,changes);
    const response=page.waitForResponse("**/v1/member/me");
    await page.evaluate(()=>{
      window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
      window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
    });
    await response;
    await expect(page.locator("[data-checking-session]")).toHaveCount(0);
    expect(errors).toEqual([]);
  }
  return {resume,loads:()=>catalogs};
}

test("시설 화면으로 돌아오면 기관이 해제한 물품 탭과 목록을 비우고 다시 허용한 경우 새로 조회한다",async({page})=>{
  const {resume,loads}=await install(page);
  await button(page,"물품 대여").click();
  await expect(page.getByText(item.name)).toBeVisible();
  await resume({kinds:["room"],qr:false});
  await expect(button(page,"QR 생성")).toHaveCount(0);
  await expect(button(page,"물품 대여")).toHaveCount(0);
  await expect(page.getByText(item.name)).toHaveCount(0);
  await expect(page.getByText(room.name)).toBeVisible();
  await resume({kinds:["room","item"]});
  await button(page,"물품 대여").click();
  await expect(page.getByText(item.name)).toBeVisible();
  expect(loads()).toBe(3);
});

test("회원 권한은 최초 기관 홈보다 우선하고 시설 중심 설정을 켜고 끄면 즉시 전환된다",async({page})=>{
  const {resume}=await install(page,{center:false});
  await expect(button(page,"장소 대관")).toBeVisible();
  await resume({center:true});
  await expect(button(page,"시설 이용")).toBeVisible();
  await expect(page.getByText(room.name)).toBeVisible();
  await resume({center:false});
  await expect(button(page,"시설 이용")).toHaveCount(0);
  await expect(button(page,"장소 대관")).toBeVisible();
});

test("변경 없는 복귀와 QR 설정 변경은 작성 중인 검색을 지우지 않고 기관 용어는 최신 설정을 쓴다",async({page})=>{
  const {resume,loads}=await install(page);
  await button(page,"물품 대여").click();
  const search=page.getByRole("searchbox");
  await search.fill("마이크");
  await resume({});
  await expect(search).toHaveValue("마이크");
  await resume({qr:false});
  await expect(button(page,"QR 생성")).toHaveCount(0);
  await expect(search).toHaveValue("마이크");
  expect(loads()).toBe(1);
  await resume({itemTitle:"장비 빌리기"});
  await expect(button(page,"장비 빌리기")).toBeVisible();
  await expect(button(page,"물품 대여")).toHaveCount(0);
});

test("지점 접수를 중단한 동안 내역을 유지하고 재개하면 이전 품목을 복원하지 않는다",async({page})=>{
  const {resume,loads}=await install(page);
  await button(page,"물품 대여").click();
  await expect(page.getByText(item.name)).toBeVisible();
  await resume({kinds:[],history:["room","item"]});
  await expect(button(page,"시설 이용")).toHaveCount(0);
  await expect(page.getByRole("heading",{name:"내 신청 내역"})).toBeVisible();
  await expect(page.getByText(item.name)).toHaveCount(0);
  expect(loads()).toBe(1);
  await resume({kinds:["room"],history:["room"]});
  await button(page,"시설 이용").click();
  await expect(page.getByText(room.name)).toBeVisible();
  await expect(button(page,"물품 대여")).toHaveCount(0);
  expect(loads()).toBe(2);
});

test("다른 앱에서 돌아온 후 대여 수량은 유지하되 허용하지 않는 신청서는 브라우저 이동으로 다시 열지 않는다",async({page})=>{
  const {resume,loads}=await install(page);
  await button(page,"물품 대여").click();
  const product=page.getByRole("button",{name:/무선 마이크/});
  await product.click();
  const quantity=page.getByLabel("대여 수량",{exact:true});
  await quantity.fill("2");
  await resume({});
  await expect(quantity).toHaveValue("2");
  await resume({qr:false});
  await expect(quantity).toHaveValue("2");
  expect(loads()).toBe(1);
  await resume({kinds:["room"]});
  await expect(page.getByText(room.name)).toBeVisible();
  await expect(quantity).toHaveCount(0);
  await page.goBack();
  await page.goForward();
  await expect(page.getByText(room.name)).toBeVisible();
  await expect(quantity).toHaveCount(0);
  await expect(button(page,"물품 대여")).toHaveCount(0);
});

for(const center of [false,true]){
  test((center?"시설":"일반")+" 회원 내역에서 해제된 신청 종류를 더 이상 조회하지 않는다",async({page})=>{
    const {resume}=await install(page,{center,kinds:[],history:["room","item"]});
    await button(page,"검색·필터").click();
    await page.getByRole("button",{name:/신청 종류/}).click();
    const ack=page.waitForRequest(r=>new URL(r.url()).searchParams.get("kind")==="item");
    await page.getByRole("option",{name:"물품 대여"}).click();
    await ack;
    await expect(page.getByText("조건에 맞는 신청이 없어요")).toBeVisible();
    const fresh=page.waitForRequest(r=>new URL(r.url()).pathname==="/v1/member/applications");
    await resume({history:["room"]});
    await expect(button(page,"검색·필터")).toBeVisible();
    expect(new URL((await fresh).url()).searchParams.has("kind")).toBe(false);
    await expect(page.getByText("아직 신청한 내역이 없어요")).toBeVisible();
    await button(page,"검색·필터").click();
    await expect(page.getByRole("button",{name:/신청 종류/})).toHaveCount(0);
  });
}

test("복귀 시 회원 웹이 중단되면 통신 오류 화면에 머물지 않고 비회원용 지점 선택을 연다",async({page})=>{
  const {resume}=await install(page);
  await expect(page.getByText(room.name)).toBeVisible();
  await page.route("**/v1/member/home",r=>r.fulfill({json:{home:{
    slug:"sample",name:"체험관",sites:[{name:"공개 지점",location:"",key:randomUUID()}],
  },session:null}}));
  await page.route("**/v1/member/me",r=>r.fulfill({status:403,json:{detail:"이 기관에서 사용할 수 없는 기능입니다."}}));
  await resume({});
  await expect(page.getByRole("link",{name:"공개 지점"})).toBeVisible();
  await expect(page.getByText(room.name)).toHaveCount(0);
  await expect(button(page,"QR 생성")).toHaveCount(0);
  await expect(page.getByText("이용자님")).toHaveCount(0);
});

test("기관이 정지되면 이전 이름과 회원 화면을 지우고 기관 안내를 표시한다",async({page})=>{
  const {resume}=await install(page);
  await expect(page.getByText(room.name)).toBeVisible();
  await page.route("**/v1/member/home",r=>r.fulfill({status:404,json:{}}));
  await page.route("**/v1/member/me",r=>r.fulfill({status:404,json:{}}));
  await resume({});
  await expect(page.getByRole("main").getByRole("alert")).toContainText("기관 주소를 확인");
  await expect(page.getByText("이용자님")).toHaveCount(0);
  await expect(page.getByText(room.name)).toHaveCount(0);
});

test("열어 둔 이용 안내도 회원의 지점별 권한에 따라 바뀌고 닫으면 초점을 돌려준다",async({page})=>{
  const {resume}=await install(page,{itemTitle:"악기 대여"});
  const help=button(page,"이용 안내");
  const dialog=page.getByRole("dialog",{name:"이용 안내"});
  await help.press("Enter");
  await expect(dialog).toContainText("본관");
  await expect(dialog).toContainText("악기 대여");
  await expect(dialog).toContainText("QR 생성");
  await expect(dialog).toContainText("비밀번호 변경");
  await expect(dialog).not.toContainText("회원가입");
  const equipment=dialog.locator("summary").filter({hasText:"악기 대여"});
  await equipment.press("Enter");
  await expect(dialog.getByText(/대여 가능한 수량/)).toBeVisible();
  await resume({qr:false,kinds:["room"],history:["room","item"]});
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText("악기 대여");
  await expect(dialog.getByText(/대여 가능한 수량/)).toHaveCount(0);
  await expect(dialog).not.toContainText("QR 생성");
  await expect(dialog).toContainText("공간 예약");
  await expect(dialog).toContainText("신청 내역");
  await page.keyboard.press("Escape");
  await expect(help).toBeFocused();
  await resume({qr:true,kinds:["item"],itemTitle:"보조 기기"});
  await help.click();
  await expect(dialog).toContainText("보조 기기");
  await expect(dialog).toContainText("QR 생성");
  await expect(dialog).not.toContainText("공간 예약");
  await dialog.getByRole("button",{name:"닫기",exact:true}).first().click();
  await expect(help).toBeFocused();
});

test("이전 내역만 볼 수 있는 회원은 새 신청과 출석 대신 기존 신청 확인 방법을 본다",async({page})=>{
  await install(page,{center:false,kinds:[],history:["visitor"],qr:false});
  await button(page,"이용 안내").click();
  const dialog=page.getByRole("dialog");
  await expect(dialog).toContainText("내 신청 내역");
  await expect(dialog).toContainText("비밀번호 변경");
  await expect(dialog).not.toContainText(/QR|회원가입|공간 예약|비회원|물품 대여|동아리/);
  await dialog.locator("summary").filter({hasText:"비밀번호 변경"}).press("Space");
  await expect(dialog.getByText(/모든 기기에서 로그아웃/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page,"이용 안내")).toBeFocused();
});
