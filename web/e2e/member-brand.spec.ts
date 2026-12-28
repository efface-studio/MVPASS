import {randomUUID} from "node:crypto";
import {expect,test,type Page} from "@playwright/test";
import {consentVersion} from "../src/lib/applications";

const titles={
  facility_title:"체험실과 체육관 공동 사용 및 기타 시설 대관 예약",
  program_title:"청소년 진로 체험 프로그램과 행사 참여 신청",
  room_title:"다목적 프로그램실과 소규모 회의 공간",
  equipment_title:"영상 촬영 장비 및 미디어 제작 물품 대여",
};
async function open(page:Page,mode:"guest"|"member"|"basic",short=false,names?:{org:string;member:string}){
  const site={id:randomUUID(),key:"demo",name:"생활문화센터",location:""};
  const options={kinds:["room","item","visitor"],modules:mode==="basic"?[]:["facility_home"],
    operations:short?{}:titles};
  const org={...options,name:names?.org??site.name,slug:"demo",member:true,signup:true,sites:[site],
    branding:{logo:null,accent:"#ffde18",revision:1}};
  const member={...options,name:names?.member??"이용자",csrf:randomUUID(),site_id:site.id,site:site.name,
    clubs:true,qr:true,expires_at:Math.floor(Date.now()/1000)+3600};
  const catalog={...options,resources:[],events:[],forms:{},retention_days:30,consent:consentVersion};
  const payloads=new Map<string,unknown>([
    ["member/home",{home:org,session:mode==="guest"?null:member}],["member/me",member],
    ["apply/catalog",catalog],["member/catalog",catalog],["member/applications",{items:[],total:0}],
    ["member/oauth",{enabled:[],linked:[]}],
  ]);
  await page.route("**/v1/**",route=>{
    const key=new URL(route.request().url()).pathname.slice(4);
    return payloads.has(key)?route.fulfill({json:payloads.get(key)}):route.abort();
  });
  await page.setViewportSize({width:320,height:700});
  await page.goto("/member");
  const menu=page.getByRole("navigation",{name:mode==="guest"?"서비스":"회원 서비스",exact:true});
  await expect(menu).toBeVisible();
  await page.evaluate(()=>document.fonts.ready.then(()=>true));
  return menu;
}

test("밝은 기관색을 보존하면서 표시 문구와 배경의 명도 대비를 확보한다",async({page})=>{
  await open(page,"guest",true);
  await expect(page.getByRole("button",{name:"회원 로그인",exact:true})).toHaveCSS("background-color","rgb(255, 222, 24)");
  const ratio=await page.locator(".portal-caption > p").evaluate(element=>{
    // Resolve mixed CSS colors with this browser's own sRGB conversion.
    const canvas=document.createElement("canvas").getContext("2d")!;
    function luminance(color:string){
      canvas.fillStyle=color;
      canvas.fillRect(0,0,1,1);
      const rgb=canvas.getImageData(0,0,1,1).data;
      return [0.2126,0.7152,0.0722].reduce((sum,weight,i)=>{
        const c=(rgb[i]??0)/255;
        return sum+weight*(c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
      },0);
    }
    const foreground=getComputedStyle(element).color;
    const background=getComputedStyle(element.closest(".portal-welcome")!).backgroundColor;
    return (luminance(background)+0.05)/(luminance(foreground)+0.05);
  });
  expect(ratio).toBeGreaterThanOrEqual(4.5);
});

test("밝은 회원증과 긴 기관명에도 QR 버튼과 소속을 함께 표시한다",async({page})=>{
  const org="서울특별시 어린이 청소년 생활문화 지원센터";
  await page.setViewportSize({width:320,height:680});
  await open(page,"member",true,{org,member:"예약 회원"});
  const pass=page.locator(".portal-person");
  await expect(pass).toHaveCSS("background-color","rgb(255, 222, 24)");
  await expect(pass.locator("h1")).toHaveCSS("color","rgb(0, 0, 0)");
  const start=page.getByRole("button",{name:"QR 생성"});
  await expect(start).toBeVisible();
  const bottom=await pass.locator(".portal-person-info").evaluate(el=>el.getBoundingClientRect().bottom);
  expect(await start.evaluate(el=>el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(bottom);
  expect(await pass.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});

for(const mode of ["guest","member","basic"] as const){
  test("긴 서비스 이름을 줄이지 않고 작은 화면에서도 메뉴를 선택한다 · "+mode,async({page})=>{
    const menu=await open(page,mode);
    const pick=menu.getByRole("button",{name:titles.program_title,exact:true});
    for(const width of [320,390,768,1280]){
      await page.setViewportSize({width,height:768});
      await expect(pick).toBeVisible();
      const {fits,lines}=await menu.evaluate(nav=>{
        const buttons=Array.from(nav.querySelectorAll("button"));
        const lines=buttons.map(button=>{
          const walker=document.createTreeWalker(button,NodeFilter.SHOW_TEXT);
          const positions=new Set<number>();
          for(let node=walker.nextNode();node;node=walker.nextNode()){
            const range=document.createRange();
            range.selectNodeContents(node);
            for(const rect of range.getClientRects())if(rect.width)positions.add(Math.round(rect.y));
          }
          return positions.size;
        });
        return {lines:Math.max(...lines),
          fits:document.documentElement.scrollWidth<=innerWidth+1&&buttons.every(b=>b.scrollWidth<=b.clientWidth+1)};
      });
      expect(fits).toBe(true);
      expect(lines).toBeLessThanOrEqual(2);
    }
    await page.setViewportSize({width:320,height:700});
    await pick.press("Enter");
    await expect(page.getByText("등록된 일정이 없어요",{exact:true})).toBeVisible();
  });
}

test("영문 기관명과 회원명 끝 단어를 나누거나 이름에 공백을 넣지 않는다",async({page})=>{
  const names={org:"MovePassCommunityConferenceCenter",member:"SampleInternationalMember"};
  await open(page,"member",true,names);
  const heading=page.getByRole("heading",{name:names.member+"님",exact:true});
  await expect(heading).toBeVisible();
  for(const [node,text,suffix] of [
    [page.locator(".portal-person-info p"),names.org,"Center"],
    [heading,names.member+"님","Member님"],
  ] as const){
    expect(await node.textContent()).toBe(text);
    const lines=await node.evaluate((element,tail)=>{
      const walk=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
      const tops=new Set<number>();
      let remaining=(element.textContent?.length??0)-tail.length;
      for(let n=walk.nextNode();n;n=walk.nextNode()){
        const size=n.textContent?.length??0;
        if(remaining<size){
          const part=document.createRange();
          part.setStart(n,Math.max(0,remaining));part.setEnd(n,size);
          for(const rect of part.getClientRects())tops.add(Math.round(rect.top));
        }
        remaining-=size;
      }
      return tops.size;
    },suffix);
    expect(lines).toBe(1);
  }
});

test("기본 이름 네 개는 휴대폰에서 계속 한 줄로 표시한다",async({page})=>{
  const menu=await open(page,"member",true);
  const buttons=menu.getByRole("button");
  await expect(buttons).toHaveCount(4);
  expect(await buttons.evaluateAll(nodes=>new Set(nodes.map(n=>n.getBoundingClientRect().top)).size)).toBe(1);
});
