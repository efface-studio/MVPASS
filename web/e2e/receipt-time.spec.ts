import {expect,test,type Page} from "@playwright/test";
import {randomUUID} from "node:crypto";
import {consentVersion, type Receipt} from "../src/lib/applications";

const at=Date.parse("2028-03-01T13:00:00+09:00")/1000;
const portal="/apply#"+"a".repeat(32)+"."+"b".repeat(32)+"."+"f".repeat(64);
const guestLink=portal+"/"+"0".repeat(64);
const event:Receipt={
  id:randomUUID(),state:"approved",kind:"visitor",event_id:randomUUID(),event_name:"겨울 음악회",
  event_location:"대강당",resource_name:null,quantity:1,submitted_at:at-86400,updated_at:at-86400,
  starts:at-3600,ends:at+120,finished_at:null,started_at:null,
};
const room:Receipt={
  ...event,kind:"room",resource_name:"연습실",event_name:null,event_location:null,event_id:null,
  resource_id:randomUUID(),starts:at+900,ends:at+4500,version:1,change_time:true,
  cancel_until:at+120,change_until:at+60,start_from:at+600,self_start:true,deadline:at+1500,
};

async function load(page:Page,rows:Receipt[],guest:boolean,skew:number){
  const unexpected:string[]=[];
  const server=new Date(at*1000).toUTCString();
  await page.setViewportSize({width:320,height:670});
  await page.clock.install({time:new Date((at+skew)*1000)});
  const home={slug:"sample",name:"청소년센터",signup:false,member:true,sites:[]};
  const member={name:"이용자",site:"본점",csrf:randomUUID(),qr:false,clubs:false,kinds:[],history_kinds:["visitor","room"]};
  const data:Record<string,unknown>={
    "member/home":{home,session:member},"member/me":member,"member/promotions":{items:[]},"member/oauth":{enabled:[],linked:[]},
    "member/applications":{items:rows,total:rows.length},
    "apply/catalog":{name:member.site,organization:home.name,consent:consentVersion,retention_days:30},
    "apply/receipt":rows[0],
  };
  await page.route("**/v1/**",route=>{
    const path=new URL(route.request().url()).pathname.slice(4);
    if(!(path in data)){unexpected.push(path);return route.abort();}
    return route.fulfill({json:data[path],headers:{date:server}});
  });
  await page.goto(guest?guestLink:"/member");
  const body=page.locator(guest?".receipt":".history-entry").first();
  await expect(body).toBeVisible();
  if(!guest)await body.locator("summary").click();
  return {body,unexpected};
}

for(const guest of [false,true]){
  const who=guest?"비회원":"회원";
  test(who+" · 기기 시계가 느려도 끝난 행사에는 취소나 일정 추가가 없다",async({page})=>{
    const {body}=await load(page,[{...event,ends:at-10}],guest,-3600);
    await expect(body).toContainText("행사 종료");
    await expect(body).not.toContainText("참석 완료");
    await expect(body).not.toContainText("행사 시간에 맞춰");
    await expect(body.getByRole("button",{name:"신청 취소"})).toHaveCount(0);
    await expect(body.getByRole("button",{name:"캘린더에 추가"})).toHaveCount(0);
  });

  test(who+" · 취소 확인 중 행사가 종료되면 제출 없이 종료를 알린다",async({page})=>{
    const {body,unexpected}=await load(page,[event],guest,3600);
    await expect(body.getByRole("button",{name:"캘린더에 추가"})).toBeVisible();
    await body.getByRole("button",{name:"신청 취소"}).click();
    const panel=page.getByRole("dialog");
    await expect(panel.getByRole("button",{name:"신청 취소"})).toBeVisible();
    await page.clock.fastForward(121000);
    await expect(panel).toContainText("종료");
    await expect(panel.getByRole("button",{name:"신청 취소"})).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(body).toContainText("행사 종료");
    await expect(body.getByRole("button",{name:"캘린더에 추가"})).toHaveCount(0);
    expect(unexpected).toEqual([]);
  });

  test(who+" · 1시간 빠른 기기에서도 예약 변경, 취소, 입실 기한을 따로 적용한다",async({page})=>{
    const {body}=await load(page,[room],guest,3600);
    const change=body.getByRole("button",{name:"예약 변경"});
    const cancel=body.getByRole("button",{name:"신청 취소"});
    const checkIn=body.getByRole("button",{name:"입실 확인"});
    await expect(cancel).toBeVisible();
    await expect(change).toBeVisible();
    await expect(checkIn).toHaveCount(0);
    await page.clock.fastForward(61000);
    await expect(change).toHaveCount(0);
    await expect(cancel).toBeVisible();
    await page.clock.fastForward(61000);
    await expect(cancel).toHaveCount(0);
    await expect(body).toContainText("취소 마감이 지났습니다");
    await page.clock.fastForward(481000);
    await expect(checkIn).toBeVisible();
    await page.clock.fastForward(900000);
    await expect(body).toContainText("기한 만료");
    await expect(checkIn).toHaveCount(0);
    await expect(body.getByRole("button",{name:"캘린더에 추가"})).toHaveCount(0);
  });
}

test("행사 종료 표시가 참석 완료, 신청 취소, 반려, 기한 만료를 덮지 않는다",async({page})=>{
  const rows=(["completed","canceled","declined","expired","waiting"] as const)
    .map(state=>({...event,id:randomUUID(),state,ends:at-60}));
  await load(page,rows,false,0);
  const items=page.locator(".history-entry summary");
  await expect(items).toHaveCount(rows.length);
  for(const [index,name] of ["참석 완료","취소","반려","기한 만료","기한 만료"].entries()){
    await expect(items.nth(index)).toContainText(name);
  }
  await expect(page.locator(".member-history")).not.toContainText("행사 종료");
  await expect(page.locator(".member-history")).not.toContainText("빈자리가 생기면");
});

test("탭에 복귀하면 열어둔 예약 변경의 기한을 확인하고 반납 처리는 유지한다",async({page})=>{
  const loan:Receipt={
    ...room,id:randomUUID(),kind:"item",state:"in_use",starts:at-2400,ends:at+40,
    resource_name:"유선 마이크",extensions_left:1,extension_minutes:30,
    self_start:false,self_finish:true,self_extend:true,change_time:false,
  };
  const {body,unexpected}=await load(page,[{...room,change_time:false,change_quantity:true},loan],false,-600);
  const second=page.locator(".history-entry").last();
  await second.locator("summary").click();
  await expect(second.getByRole("button",{name:"이용 연장"})).toBeVisible();
  await body.getByRole("button",{name:"예약 변경"}).click();
  const dialog=page.getByRole("dialog");
  await expect(dialog.getByRole("button",{name:"예약 변경"})).toBeVisible();
  await page.clock.setSystemTime(new Date((at-600+70)*1000));
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(dialog.getByRole("button",{name:"예약 변경"})).toHaveCount(0);
  await expect(dialog).toContainText("기한이 지났습니다");
  await page.keyboard.press("Escape");
  await expect(second.getByRole("button",{name:"이용 연장"})).toHaveCount(0);
  await expect(second.getByRole("button",{name:"반납 확인"})).toBeVisible();
  await expect(body.getByRole("button",{name:"신청 취소"})).toBeVisible();
  expect(unexpected).toEqual([]);
});

test("비회원 접수도 고른 행사가 끝나거나 예약 시간이 지나면 마감된 선택을 비운다",async({page})=>{
  const form={revision:1,fields:[],name_rule:"hidden",phone_rule:"hidden"};
  const booking={interval:5,minimum:5,maximum:30,same_day:true,advance_days:3,cutoff:1440,notice:0,cancel_notice:0,automatic:true};
  const catalog={
    name:"본점",organization:"예시 기관",location:"",consent:consentVersion,retention_days:30,
    kinds:["visitor","room"],forms:{room:form},
    resources:[{id:randomUUID(),kind:"room",name:"연습실",units:8,photo:null,booking}],
    events:[{...form,id:event.event_id,name:event.event_name,starts:event.starts,ends:event.ends,
      photo:null,units:5,registered:1,wait_limit:0,waiting:0,location:event.event_location}],
  };
  await page.clock.install({time:new Date((at-3600)*1000)});
  await page.route("**/v1/apply/catalog",r=>r.fulfill({json:catalog,headers:{date:new Date(at*1000).toUTCString()}}));
  await page.route("**/v1/apply/slots",r=>r.fulfill({json:{day:"2028-03-01",interval:5,minimum:5,reason:"",
    slots:[[at+300,at+1200],[at+600,at+1200]]}}));
  await page.goto(portal);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("행사 신청").click();
  await button("참여 행사").click();
  await page.getByRole("option",{name:/겨울 음악회/}).click();
  await expect(button("참가 신청")).toBeVisible();
  await page.clock.fastForward(121000);
  await expect(button("참가 신청")).toHaveCount(0);
  await expect(page.getByText("행사가 종료되어 신청할 수 없어요.")).toBeVisible();
  await button("장소 대관").click();
  await button("대관 장소").click();
  await page.getByRole("option",{name:/연습실/}).click();
  await button("시작 시간").click();
  await page.getByRole("option",{name:"13:05"}).click();
  await expect(button("종료 시간")).toBeVisible();
  await page.clock.fastForward(181000);
  await expect(button("종료 시간")).toHaveCount(0);
  await expect(page.getByText(/선택한 시간이 마감/)).toBeVisible();
  await button("시작 시간").click();
  await expect(page.getByRole("option",{name:"13:05"})).toHaveCount(0);
  await expect(page.getByRole("option",{name:"13:10"})).toBeVisible();
});
