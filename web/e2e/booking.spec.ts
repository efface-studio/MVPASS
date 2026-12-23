import {expect,test,type Page,type Route} from "@playwright/test";
import {randomUUID} from "node:crypto";
import {consentVersion} from "../src/lib/applications";
import {bookingDateAvailable,type SlotQuery} from "../src/lib/booking";

const policy={interval:30,maximum:120,minimum:30,automatic:true,notice:0,cancel_notice:15,
  advance_days:3,same_day:true,cutoff:720,release_at:540};
const day="2028-02-28";
const at=(date:string,time="08:15")=>Date.parse(date+"T"+time+":00+09:00")/1000;
const form={revision:1,fields:[],name_rule:"hidden",phone_rule:"hidden"};
const byName=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const group=(page:Page,name:string)=>page.getByRole("group",{name,exact:true});

async function open(page:Page,kind:"room"|"item"="room",width=320){
  const site={id:randomUUID(),name:"테스트 본관"};
  const service={modules:["facility_home","facility_visit","facility_party","member_profile"],kinds:[kind],
    operations:{area:"중구",party_limit:3,guardian_age:14,release_minutes:10,same_day:true}};
  const member={...service,site:site.name,site_id:site.id,name:"예약 회원",csrf:randomUUID(),qr:false,
    expires_at:at(day)+86400,clubs:false};
  const asset={id:randomUUID(),name:kind==="room"?"합주실":"악기",kind,units:6,booking:policy,
    ...(kind==="room"?{center:{category:"음악",max_hours:2}}:{conditions:{cost:{amount:1000,per_minutes:30,per_unit:true}},rental:{mode:"scheduled",max_quantity:3,available:3,
      pickup_minutes:10,pickup:"안내실",return_place:"안내실",linked_ids:[],revision:1}})};
  const calls:SlotQuery[]=[];
  let releaseProfile:()=>void=()=>{};
  const profileReady=new Promise<void>(resolve=>{releaseProfile=resolve;});
  const errors:string[]=[];
  page.on("pageerror",error=>errors.push(error.name));
  await page.setViewportSize({width,height:720});
  await page.clock.setFixedTime(new Date(at(day)*1000));
  await page.route("**/v1/**",route=>{
    const path=new URL(route.request().url()).pathname.slice(4);
    const send=(json:unknown)=>route.fulfill({json});
    if(path==="tenant/home")return send({...service,name:site.name,slug:"test",signup:false,member:true,sites:[site]});
    if(path==="member/session")return send(member);
    if(path==="member/catalog")return send({...service,resources:[asset],events:[],forms:{[kind]:form},consent:consentVersion,retention_days:30});
    if(path==="member/oauth")return send({enabled:[],linked:[]});
    if(path==="member/profile")return profileReady.then(()=>send({area:service.operations.area}));
    if(path==="member/slots"){
      const query:SlotQuery=route.request().postDataJSON();
      calls.push(query);
      const date=query.from_day??query.day??day;
      if(date==="2028-02-29"||query.quantity===3)return send({day:date,slots:[],reason:"지점 행사로 마감되었습니다."});
      const base=at(date,"09:00");
      const slots=Array.from({length:18},(_,i)=>{
        const start=base+i*1800;
        return [start,i<3?base+3*1800:start+7200];
      }).filter((_,i)=>i!==3&&i!==4);
      slots.push([at(date,"23:30"),at(date,"23:30")+1800]);
      return send({day:date,slots,minimum:query.minutes||30,interval:30,reason:""});
    }
    errors.push(path);return route.abort();
  });
  await page.goto("/member");
  await page.getByRole("button",{name:new RegExp(asset.name)}).click();
  // Simulate a slow profile without relying on the timing of an actual network.
  await expect(page.getByRole("heading",{name:asset.name,exact:true})).toBeFocused();
  releaseProfile();
  await expect(group(page,"시작 시간")).toBeVisible();
  return {calls,errors};
}

test("한국 시간에 맞춰 예약 개시와 당일 마감, 운영 기간을 적용한다",()=>{
  const allowed=(date:string,time:string,rules=policy)=>bookingDateAvailable(date,day+"T"+time,rules);
  expect(allowed("2028-02-27","08:00")).toBe(false);
  expect(allowed("2028-03-02","08:59")).toBe(false);
  expect(allowed("2028-03-02","09:00")).toBe(true);
  expect(allowed("2028-03-03","10:00")).toBe(false);
  expect(allowed(day,"11:59")).toBe(true);
  expect(allowed(day,"12:00")).toBe(false);
  expect(allowed(day,"08:00",{...policy,same_day:false})).toBe(false);
  expect(bookingDateAvailable(day,day+"T08:00",{...policy,first_day:"2028-02-29"})).toBe(false);
  expect(bookingDateAvailable("2028-03-01",day+"T08:00",{...policy,last_day:"2028-02-29"})).toBe(false);
});

test("첫 화면에서 시간 비교와 키보드 선택, 연속 이용 한도와 자정을 확인한다",async({page})=>{
  const {calls,errors}=await open(page);
  const starts=group(page,"시작 시간");
  const ends=group(page,"종료 시간");
  const first=starts.getByRole("radio").first();
  await expect(first).toBeInViewport();
  expect((await first.boundingBox())?.y).toBeLessThan(345);
  await expect(first).not.toBeChecked();
  await expect(ends).toHaveCount(0);
  await expect(starts.getByRole("radio",{name:"10:30"})).toHaveCount(0);
  await first.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await expect(starts.getByRole("radio",{name:"09:30"})).toBeChecked();
  await ends.getByRole("radio").last().check();
  await expect(page.getByText("09:30 – 10:30 · 60분 이용")).toBeVisible();
  await starts.getByRole("radio",{name:"10:00"}).check();
  await expect(ends.getByRole("radio")).toHaveCount(1);
  await expect(page.getByText("10:00 – 10:30 · 30분 이용")).toBeVisible();
  await byName(page,"전체 17개 보기").click();
  const last=starts.getByRole("radio",{name:"23:30"});
  await last.check();
  await byName(page,"접기").click();
  await expect(last).toBeInViewport();
  await expect(last).toBeChecked();
  await expect(page.getByText("23:30 – 24:00 · 30분 이용")).toBeVisible();
  expect(await page.locator(".yc-reserve form").evaluate(f=>new FormData(f as HTMLFormElement).get("ends"))).toBe("2028-02-29T00:00");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(calls).toHaveLength(1);expect(errors).toEqual([]);
});

test("마감일과 다음 가능 날짜를 구분하고 허용 기간 밖의 날짜는 선택하지 않는다",async({page})=>{
  const {calls,errors}=await open(page,"room",390);
  await expect(byName(page,"이전 날짜")).toBeDisabled();
  await group(page,"시작 시간").getByRole("radio").first().check();
  await byName(page,"다음 날짜").click();
  await expect(page.getByText("지점 행사로 마감되었습니다.")).toBeVisible();
  await expect(group(page,"시작 시간")).toHaveCount(0);
  await expect(page.locator("input[name=ends]")).toHaveCount(0);
  await byName(page,"다음 가능 시간 찾기").click();
  await byName(page,"이 시간 선택").click();
  await expect(page.locator("[name=booking-day]")).toHaveValue("2028-03-01");
  await expect(byName(page,"다음 날짜")).toBeDisabled();
  await expect(group(page,"시작 시간").getByRole("radio").first()).toBeChecked();
  await page.getByRole("button",{name:/이용 날짜 ·/}).click();
  const calendar=page.getByRole("dialog",{name:"이용 날짜"});
  await expect(calendar.getByRole("button",{name:/^2028-03-02 /})).toBeDisabled();
  await calendar.getByRole("button",{name:/^2028-02-28 /}).click();
  await expect(group(page,"시작 시간")).toBeVisible();
  await expect(page.locator("input[name=starts]:checked")).toHaveCount(0);
  expect(calls.map(x=>x.from_day??x.day)).toEqual([undefined,"2028-02-29","2028-03-01",day]);
  expect(errors).toEqual([]);
});

test("다른 탭에서 돌아왔을 때 당일 마감 시각이 지난 선택은 제출하지 않는다",async({page})=>{
  const {errors}=await open(page,"room",768);
  await group(page,"시작 시간").getByRole("radio").last().check();
  await page.clock.setFixedTime(new Date(at(day,"12:00")*1000));
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".member-booking").getByRole("alert")).toContainText("마감");
  await expect(page.locator("input[name=ends]")).toHaveCount(0);
  await page.locator("input[name=agree]").check();
  await byName(page,"예약 내용 확인").click();
  await expect(page.getByText("예약 가능한 시작·종료 시간을 선택해 주세요.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("예약 대여의 수량을 바꾸면 이전 시간을 해제하고 재고를 다시 조회한다",async({page})=>{
  const {calls,errors}=await open(page,"item",1366);
  await group(page,"시작 시간").getByRole("radio").first().check();
  const cost=page.getByRole("complementary",{name:"예상 비용"});
  await expect(cost).toContainText("1,000원");
  await group(page,"종료 시간").getByRole("radio").last().check();
  await expect(cost).toContainText("예상 이용료 3,000원");
  await page.getByLabel("대여 수량").fill("3");
  await expect(page.getByText("지점 행사로 마감되었습니다.")).toBeVisible();
  await expect(group(page,"종료 시간")).toHaveCount(0);
  await page.getByLabel("대여 수량").fill("2");
  await expect(group(page,"시작 시간")).toBeVisible();
  await expect(page.locator("input[name=starts]:checked")).toHaveCount(0);
  await group(page,"시작 시간").getByRole("radio").first().check();
  await expect(cost).toContainText("예상 이용료 2,000원");
  await page.clock.setFixedTime(new Date(at(day,"12:00")*1000));
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(cost).toContainText("시간을 선택하면");
  expect(calls.map(x=>[x.kind,x.quantity])).toEqual([["item",1],["item",3],["item",2]]);
  expect(errors).toEqual([]);
});

test("확인창에서 첫 예약 시간이 지나면 기한이 끝난 예약을 보내지 않고 동반 회원 입력을 유지한다",async({page})=>{
  const {errors,calls}=await open(page,"room",390);
  await page.route("**/v1/member/party",route=>route.fulfill({json:{
    attendees:[{name:"예약 회원",last:"123",leader:true},{name:"동반 회원",last:"456",leader:false}],
  }}));
  const starts=group(page,"시작 시간");
  await starts.getByRole("radio",{name:"09:00"}).check();
  await byName(page,"동반 회원 추가").click();
  const companion=page.getByLabel("동반 회원 1",{exact:true});
  await companion.fill("동반 회원");
  await page.getByLabel("회원번호",{exact:true}).fill("20281234");
  await page.locator("input[name=agree]").check();
  await byName(page,"예약 내용 확인").click();
  const panel=page.getByRole("dialog");
  await expect(panel.getByRole("button",{name:"예약 확정"})).toBeVisible();
  await page.clock.setFixedTime(new Date(at(day,"09:00")*1000));
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(panel.getByRole("button",{name:"예약 확정"})).toBeVisible();
  await page.clock.setFixedTime(new Date((at(day,"09:00")+1)*1000));
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(panel).toContainText("마감");
  await expect(panel.getByRole("button",{name:"예약 확정"})).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(starts.getByRole("radio",{name:"09:00"})).toHaveCount(0);
  await expect(starts.getByRole("radio",{name:"09:30"})).toBeVisible();
  await expect(companion).toHaveValue("동반 회원");
  expect(calls).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("예약 시간과 다음 시간 조회가 지연돼도 입력한 동반자를 지우지 않고 다시 조회한다",async({page})=>{
  await page.clock.install({time:new Date(at(day)*1000)});
  const {errors}=await open(page,"room",390);
  await byName(page,"동반 회원 추가").click();
  const companion=page.getByLabel("동반 회원 1",{exact:true});
  await companion.fill("동반 회원");
  const pending:Route[]=[];
  const path="**/v1/member/slots";
  const stall=async(label:string)=>{
    await page.route(path,route=>{pending.push(route);});
    await byName(page,label).click();
    await expect.poll(()=>pending.length).toBe(1);
    await page.clock.fastForward(12100);
    await expect(page.getByText(/응답이 늦어지고 있어요/)).toBeVisible({timeout:2000});
    await page.unroute(path);
    await pending.pop()?.abort();
    await expect(companion).toHaveValue("동반 회원");
  };
  await stall("가능 시간 다시 확인");
  await byName(page,"가능 시간 다시 확인").click();
  await expect(group(page,"시작 시간")).toBeVisible();
  await stall("다음 가능 시간 찾기");
  await byName(page,"닫기").click();
  await expect(group(page,"시작 시간")).toBeVisible();
  expect(errors).toEqual([]);
});

test("동반자 확인이 지연되면 선택 시간과 입력을 유지하고 예약 확정은 직접 눌러야 한다",async({page})=>{
  await page.clock.install({time:new Date(at(day)*1000)});
  const {errors}=await open(page,"room",390);
  const pending:Route[]=[];
  const path="**/v1/member/party";
  await page.route(path,route=>{pending.push(route);});
  const first=group(page,"시작 시간").getByRole("radio",{name:"09:00"});
  await first.check();
  await byName(page,"동반 회원 추가").click();
  const companion=page.getByLabel("동반 회원 1",{exact:true});
  await companion.fill("동반 회원");
  await page.getByLabel("회원번호",{exact:true}).fill("20281234");
  await page.locator("input[name=agree]").check();
  const review=byName(page,"예약 내용 확인");
  await review.click();
  await expect.poll(()=>pending.length).toBe(1);
  await page.clock.fastForward(12100);
  await expect(page.getByText(/응답이 늦어지고 있어요/)).toBeInViewport({timeout:2000});
  await expect(page.getByText(/응답이 늦어지고 있어요/)).toBeFocused();
  await expect(review).toBeEnabled();
  await expect(first).toBeChecked();
  await expect(companion).toHaveValue("동반 회원");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.unroute(path);
  await pending.pop()?.abort();
  await page.route(path,route=>route.fulfill({json:{
    attendees:[{name:"예약 회원",last:"123",leader:true},{name:"동반 회원",last:"456",leader:false}],
  }}));
  await review.click();
  await expect(page.getByRole("dialog").getByRole("button",{name:"예약 확정"})).toBeVisible();
  expect(errors).toEqual([]);
});
