import { expectExcel } from "./expectExcel";
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";

const button = (root: Page|Locator, name:string) => root.getByRole("button",{name,exact:true});
const dialog = (page:Page, name:string) => page.getByRole("dialog",{name,exact:true});

async function addTemplate(form:Locator,name:string) {
  await button(form,"자주 쓰는 항목").click();
  await form.getByRole("listbox",{name:"자주 쓰는 항목"}).getByRole("option",{name,exact:true}).click();
}

test.beforeEach(async ({page})=>{
  const organization=process.env.FP_TEST_ORGANIZATION;
  const password=process.env.FP_TEST_PASSWORD;
  if (!organization?.startsWith("qa-") || !password) throw Error("api에서 python -m tests.browser로 실행하세요.");
  await page.goto("/admin#applications");
  await page.getByLabel("조직 코드").fill(organization);
  await page.getByLabel("계정",{exact:true}).fill("owner");
  await page.getByLabel("비밀번호").fill(password);
  await button(page,"로그인").click();
  await expect(page.getByRole("heading",{name:"신청 관리",exact:true})).toBeVisible();
});

async function asset(page:Page, type:string, name:string) {
  await button(page,"장소·물품 관리").click();
  await button(page,type+" 등록").click();
  const form=dialog(page,type+" 등록");
  await form.getByLabel(type+" 이름").fill(name);
  await form.locator('input[name="units"]').fill("4");
  await button(form,"등록").click();
  await expect(page.getByRole("cell",{name,exact:true})).toBeVisible();
}

async function portal(page:Page) {
  await button(page,"접수 설정").click();
  const view=dialog(page,"접수 설정");
  await expect(view.getByRole("link").or(button(view,"신청 링크 발급"))).toBeVisible();
  if (await button(view,"신청 링크 발급").isVisible()) {
    await button(view,"신청 링크 발급").click();
    await button(dialog(page,"신청 링크 발급"),"발급").click();
  }
  const link=await view.getByRole("link",{name:"신청 화면 열기"}).getAttribute("href");
  if(!link || !link.includes("/apply#")) throw Error("링크가 없습니다.");
  await page.keyboard.press("Escape");
  return link;
}

async function fill(root:Page|Locator, name:string, visitor:boolean) {
  await root.getByLabel(visitor?"참가자 이름":"신청자 이름").fill(name);
  await root.getByLabel("연락처").fill("010-0000-0000");
  if(!visitor)await root.getByLabel("소속 (선택)").fill("웹 테스트");
}

for (const [type,nav,start,finish,done,resource,kind] of [
  ["장소 대관","장소 대관","사용 시작","사용 종료","사용 완료","가상 세미나실","장소"],
  ["물품 대여","물품 대여","대여 처리","반납 처리","반납 완료","가상 스피커","물품"],
] as const) {
  test(type+" 신청, 연락처 확인, 승인, 이용 처리와 완료 상태 재조회",async ({page,browser})=>{
    if (resource) await asset(page,kind,resource);
    await expectExcel(page,"장소 및 물품");
    const url=await portal(page);
    const user=await browser.newPage({viewport:{width:390,height:844}});
    const invalidRequests:string[]=[];
    user.on("request",req=>{
      const address=new URL(req.url());
      if(address.search.includes(new URL(url).hash.slice(1)) || address.pathname.includes("/admin")) invalidRequests.push("누출");
    });
    await user.goto(url);
    await button(user,type).click();
    await expect(user.locator("select,input[type=date],input[type=datetime-local]")).toHaveCount(0);
    expect(await user.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    if (resource) {
      await button(user,type==="장소 대관"?"대관 장소":"대여 물품").click();
      await user.getByRole("option",{name:new RegExp(resource)}).click();
      await user.locator('[name="quantity"]').fill("3");
    }
    await user.getByRole("button",{name:/^시작 일시(?: · |$)/}).click();
    await expect(dialog(user,"시작 일시")).toBeVisible();
    await user.keyboard.press("Escape");
    const name=type+" 확인용";
    await fill(user,name,!resource);
    await button(user,type+" 신청").click();
    await expect(user.getByRole("main").getByRole("alert")).toBeVisible();
    await user.getByRole("checkbox").check();
    await button(user,type+" 신청").click();
    await expect(user.getByRole("heading",{name:type+" · 승인 대기"})).toBeVisible();
    await expect(user.locator("body")).not.toContainText("01000000000");
    await page.reload();
    await button(page,nav).click();
    const row=page.getByRole("row").filter({hasText:name});
    await expect(row).toHaveCount(1);
    await expect(row).not.toContainText("01000000000");
    await expectExcel(page,type);
    await button(row,"상세").click();
    await button(page,"연락처·상세 정보 확인").click();
    await expect(page.getByRole("dialog")).toContainText("01000000000");
    await expect(page.getByRole("dialog")).toContainText("웹 테스트");
    await page.keyboard.press("Escape");
    for(const [op,confirm] of [["승인","신청 승인"],[start,start],[finish,finish]] as const) {
      await button(row,op).click();
      await button(dialog(page,confirm),confirm).click();
    }
    await expect(row).toContainText(done);
    await user.reload();
    await expect(user.getByRole("heading",{name:type+" · "+done})).toBeVisible();
    await expect(button(user,"신청 취소")).toHaveCount(0);
    await user.getByRole("link",{name:"다른 신청하기"}).click();
    await expect(user.getByRole("heading",{name:"이용 신청"})).toBeVisible();
    expect(invalidRequests).toHaveLength(0);
    await user.close();
  });
}

test("관리자 대관 접수, 대시보드 알림과 반려 시 신청자 정보 삭제",async ({page})=>{
  await page.setViewportSize({width:375,height:810});
  await asset(page,"장소","자료실");
  await button(page,"장소 대관").click();
  await button(page,"장소 대관 등록").click();
  const form=dialog(page,"장소 대관 신청 등록");
  await button(form,"대관 장소").click();
  await page.getByRole("option",{name:/자료실/}).click();
  await fill(form,"오프라인 접수",false);
  await form.getByRole("checkbox").check();
  await button(form,"신청 접수").click();
  await expect(page.getByRole("table")).toContainText("오프라인 접수");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.goto("/admin");
  await page.reload();
  await expectExcel(page,"처리할 신청");
  await button(page,"승인 대기 1건").click();
  await expect(button(page,"신청 상태")).toContainText("승인 대기");
  await button(page,"반려").click();
  await button(dialog(page,"신청 반려"),"신청 반려").click();
  await expect(page.getByText("조건에 맞는 신청이 없습니다.")).toBeVisible();
  await button(page,"초기화").click();
  await expect(page.getByRole("table")).toContainText("정보 삭제");
  await expect(page.getByRole("table")).not.toContainText("오프라인 접수");
});

async function createEvent(page:Page,name:string,custom=false){
  await button(page,"행사 관리").click();
  await button(page,"행사 등록").click();
  const form=dialog(page,"행사 등록");
  await form.getByLabel("행사 이름").fill(name);
  await form.getByLabel("행사 장소").fill("창작실");
  await button(form,"로봇 체험").click();
  if(custom){
    await addTemplate(form,"거주지");
    await addTemplate(form,"연령");
    await addTemplate(form,"성별");
    await form.getByRole("checkbox",{name:"필수",exact:true}).nth(1).check();
  }
  await button(form,"행사 등록").click();
  await expect(page.getByRole("row").filter({hasText:name})).toBeVisible();
}

test("행사 참여 정보와 집계, 관리자 참석 확인 및 온라인 결과",async ({page,browser})=>{
  await createEvent(page,"과학 체험",true);
  const url=await portal(page);
  const user=await browser.newPage({viewport:{width:375,height:812}});
  await user.goto(url);
  await button(user,"행사 신청").click();
  await button(user,"참여 행사").click();
  await user.getByRole("option",{name:/과학 체험/}).click();
  await expect(user.getByRole("img",{name:/로봇 체험/})).toBeVisible();
  await fill(user,"참가자 예시",true);
  await user.getByLabel("거주지 (선택)").fill("가상동");
  await user.getByRole("checkbox").check();
  await button(user,"참가 신청").click();
  await expect(user.getByRole("main").getByRole("alert")).toBeVisible();
  await button(user,"연령").click();
  await user.getByRole("option",{name:"중등"}).click();
  await button(user,"성별 (선택)").click();
  await user.getByRole("option",{name:"여"}).click();
  await button(user,"참가 신청").click();
  await expect(user.getByRole("heading",{name:"행사 신청 · 신청 완료"})).toBeVisible();
  await button(page,"행사 관리").click();
  const row=page.getByRole("row").filter({hasText:"과학 체험"});
  await expectExcel(page,"행사 현황");
  await button(row,"응답 집계").click();
  await button(page,"항목별 인원 확인").click();
  await expectExcel(page,"참가자 응답 집계");
  await expect(page.getByRole("dialog").getByText("중등",{exact:true}).locator("..")).toContainText("1명");
  await page.keyboard.press("Escape");
  await button(row,"참가자").click();
  const applicant=page.getByRole("row").filter({hasText:"참가자 예시"});
  await expectExcel(page,"행사신청자");
  await expect(applicant).not.toContainText("가상동");
  await button(applicant,"상세").click();
  await button(page,"연락처·상세 정보 확인").click();
  await expect(page.getByRole("dialog")).toContainText("가상동");
  await page.keyboard.press("Escape");
  await button(applicant,"참석 확인").click();
  await button(dialog(page,"참석 확인"),"참석 확인").click();
  await expect(applicant).toContainText("참석 완료");
  await user.reload();
  await expect(user.getByRole("heading",{name:"행사 신청 · 참석 완료"})).toBeVisible();
  await user.close();
});

test("행사 신청 취소와 만료된 신청 주소 차단",async ({page,browser})=>{
  await createEvent(page,"신청 취소 시험");
  const url=await portal(page);
  const user=await browser.newPage();
  await user.goto(url);
  await button(user,"행사 신청").click();
  await button(user,"참여 행사").click();
  await user.getByRole("option",{name:/신청 취소 시험/}).click();
  await fill(user,"직접 취소",true);
  await user.getByRole("checkbox").check();
  await button(user,"참가 신청").click();
  // The provisional receipt and the server-confirmed receipt share a cancel
  // button. Wait for the status line to settle before tapping the latter.
  await expect(button(user,"신청 상태 새로고침")).toBeEnabled();
  await button(user,"신청 취소").click();
  const confirmation = dialog(user,"신청을 취소할까요?");
  await expect(confirmation).toBeVisible();
  await button(confirmation,"신청 취소").click();
  await expect(user.getByRole("heading",{name:"행사 신청 · 취소"})).toBeVisible();
  await button(page,"접수 설정").click();
  await expect(button(page,"신청 중지")).toBeHidden();
  await dialog(page,"접수 설정").getByText("신청 링크 재발급 및 중지",{exact:true}).click();
  await button(page,"신청 중지").click();
  await button(dialog(page,"신청 링크 중지"),"중지").click();
  await expect(button(page,"신청 링크 발급")).toBeVisible();
  await user.reload();
  await expect(user.getByRole("main").getByRole("alert")).toContainText("사용할 수 없습니다");
  await user.goto(new URL(url).origin+"/apply");
  await expect(user.getByRole("heading",{name:"사업장 신청 링크가 필요합니다"})).toBeVisible();
  await user.close();
});

test("장소·물품 검색과 필터는 제목에 맞춰 정렬되고 좁은 화면에서도 잘리지 않는다", async ({page,browserName})=>{
  await button(page,"장소·물품 관리").click();
  const search=page.getByRole("searchbox",{name:"장소·물품 검색"});
  await search.fill("검색 결과가 없는 조건");
  for (const width of [1366,1024,768,651,650,390,320]) {
    await page.setViewportSize({width,height:815});
    const layout=await search.evaluate(input=>{
      const list=input.closest("section")!;
      const card=list.getBoundingClientRect();
      const title=list.querySelector("h2")!.getBoundingClientRect();
      const field=input.getBoundingClientRect();
      const [kind,state]=Array.from(list.querySelectorAll(".inventory-filters button"),b=>b.getBoundingClientRect());
      if(!kind||!state) throw Error("장소·물품 필터가 없습니다.");
      return {
        inset:field.left-card.left, aligned:Math.abs(field.left-title.left)<1,
        fits:state.right<=card.right-(field.left-card.left)+1 && kind.right<state.left
          && document.documentElement.scrollWidth<=innerWidth,
        grouped:innerWidth<=650
          ? field.bottom<kind.top && Math.abs(state.right-field.right)<1 && Math.abs(kind.left-field.left)<1
          : field.right<kind.left && Math.abs(kind.top-field.top)<1,
      };
    });
    expect(layout.inset).toBeGreaterThanOrEqual(16);
    expect(layout,String(width)).toMatchObject({aligned:true,fits:true,grouped:true});
  }
  // macOS WebKit includes buttons in keyboard navigation with Option+Tab.
  await search.press(browserName==="webkit" ? "Alt+Tab" : "Tab");
  const kind=button(page,"장소·물품 종류");
  await expect(kind).toBeFocused();
  await kind.press("ArrowDown");
  await expect(page.getByRole("listbox")).toBeInViewport({ratio:1});
  await page.keyboard.press("Escape");
  await expect(kind).toBeFocused();
});

test("장소·물품 사진과 접수 설정, 검색, 중지, 보관 및 복구", async ({page,browser})=>{
  const name="센터 촬영용 마이크";
  await button(page,"장소·물품 관리").click();
  await button(page,"물품 등록").click();
  const editor=dialog(page,"물품 등록");
  await editor.getByLabel("물품 이름").fill(name);
  await button(editor,"무선 마이크").click();
  await button(editor,"등록").click();
  const row=page.getByRole("row").filter({hasText:name});
  await expect(row.locator(".asset-thumb")).toHaveJSProperty("naturalWidth",960);
  const link=await portal(page);
  await button(page,"접수 설정").click();
  for(const action of ["시작","중지"]){
    const title="키오스크 접수 "+action;
    await button(page,title).click();
    await button(dialog(page,title),action).click();
    await expect(page.getByRole("link",{name:"신청 화면 열기"})).toHaveAttribute("href",link);
  }
  await page.keyboard.press("Escape");
  const user=await browser.newPage({viewport:{width:375,height:810}});
  await user.goto(link);
  await button(user,"물품 대여").click();
  await button(user,"대여 물품").click();
  await user.getByRole("option",{name:new RegExp(name)}).click();
  await expect(user.getByRole("img",{name:"무선 마이크 예시 사진"})).toHaveJSProperty("naturalWidth",960);
  await user.close();
  const search=page.getByRole("searchbox",{name:"장소·물품 검색"});
  await search.fill("일치하지 않는 이름");
  await expect(row).toHaveCount(0);
  await search.fill("촬영용");
  async function change(action:string) {
    await button(row,action).click();
    await button(dialog(page,"장소·물품 "+action),action).click();
  }
  await change("접수 중지");
  await expect(button(row,"접수 재개")).toBeVisible();
  await change("보관");
  await expect(row).toHaveCount(0);
  await button(page,"접수 상태").click();
  await page.getByRole("option",{name:"보관함"}).click();
  await change("복구");
  await change("접수 재개");
  await expect(button(row,"접수 중지")).toBeVisible();
  await page.setViewportSize({width:375,height:820});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("가입 양식의 항목 변경, 접수와 응답 조회",async ({page})=>{
  await page.getByRole("link",{name:"사용자",exact:true}).click();
  await button(page,"회원가입 항목 설정").click();
  const settings=dialog(page,"회원가입 항목 설정");
  await button(settings,"항목 추가").click();
  await settings.getByLabel("항목 이름").first().fill("비상 연락 메모");
  await addTemplate(settings,"성별");
  await addTemplate(settings,"거주지");
  await button(settings,"2번 항목 위로").click();
  await settings.getByLabel("표시").nth(1).uncheck();
  await settings.getByLabel("필수").last().check();
  await button(settings,"저장").click();
  await expect(settings).toHaveCount(0);
  await button(page,"사용자 등록").click();
  const add=dialog(page,"사용자 등록");
  await expect(add.getByLabel("비상 연락 메모",{exact:true})).toHaveCount(0);
  await add.getByLabel("이름",{exact:true}).fill("양식 검증");
  const login = "assist-" + crypto.randomUUID().slice(0, 10);
  const password = crypto.randomUUID();
  const idField = add.getByLabel("회원 아이디 (선택)");
  await expect(add.getByLabel("회원 비밀번호",{exact:true})).toHaveCount(0);
  await idField.fill(login);
  const secret = add.getByLabel("회원 비밀번호",{exact:true});
  await secret.fill(password);
  await button(add,"회원 비밀번호 보기").click();
  await expect(secret).toHaveAttribute("type","text");
  await idField.clear();
  await expect(secret).toHaveCount(0);
  await idField.fill(login);
  await expect(secret).toHaveValue("");
  await expect(secret).toHaveAttribute("type","password");
  await secret.fill(password);
  await add.getByLabel("회원 비밀번호 확인",{exact:true}).fill(password+"!");
  await add.getByLabel("소속",{exact:true}).fill("모임");
  await add.getByLabel("거주지",{exact:true}).fill("예시구");
  await button(add,"성별 (선택)").click();
  await add.getByRole("option",{name:"남",exact:true}).click();
  await add.getByRole("button",{name:/^종료 일시(?: · |$)/}).click();
  await button(page,"다음 달").click();
  await page.getByRole("dialog",{name:"종료 일시"}).getByRole("button",{name:/-15 /}).first().click();
  await button(page,"적용").click();
  await button(add,"저장").click();
  await expect(add.getByText("회원 비밀번호가 일치하지 않습니다.")).toBeVisible();
  await add.getByLabel("회원 비밀번호 확인",{exact:true}).fill(password);
  const created = page.waitForResponse(response => response.url().endsWith("/people") && response.request().method() === "POST");
  await button(add,"저장").click();
  const response = await created;
  expect(response.status()).toBe(201);
  const data = response.request().postDataJSON();
  expect(data.member?.login).toBe(login);
  expect(data.member?.password === password).toBe(true);
  expect(Object.keys(await response.json())).toEqual(["id"]);
  await expect(add).toHaveCount(0);
  await button(page,"양식 검증 관리").click();
  await page.getByRole("button",{name:"가입 응답",exact:true}).click();
  await button(page,"가입 응답 확인").click();
  await expect(dialog(page,"가입 응답")).toContainText("예시구");
  await expect(dialog(page,"가입 응답")).not.toContainText("비상 연락 메모");
});

test("물품별 수령 규칙과 연계 품목을 모바일로 신청하고 함께 인계·반납한다",async({page,browser})=>{
  const mic="대여 검증 마이크",stand="마이크 스탠드";
  await asset(page,"물품",mic);
  await asset(page,"물품",stand);
  const url=await portal(page);
  await button(page,"물품 대여").click();
  const label="물품별 대여·수령 설정";
  await button(page,label).click();
  const editor=dialog(page,label);
  await button(editor,"물품 선택").click();
  await page.getByRole("option",{name:new RegExp(mic)}).click();
  await editor.getByLabel("이 물품에 별도 대여 규칙 적용").check();
  await editor.getByLabel("1회 대여 한도 (개)").fill("2");
  await editor.getByLabel("수령 장소").fill("1층 안내 데스크");
  await editor.getByLabel("반납 장소").fill("후문 반납함");
  await editor.getByLabel("수령 기한 (신청 후 몇 분)").fill("20");
  await editor.getByLabel(stand,{exact:false}).check();
  await page.setViewportSize({width:320,height:680});
  expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBeTruthy();
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  await page.setViewportSize({width:1366,height:800});
  const visitor=await browser.newPage({viewport:{width:360,height:760}});
  await visitor.goto(url);
  await button(visitor,"물품 대여").click();
  await button(visitor,"대여 물품").click();
  await visitor.getByRole("option",{name:new RegExp(mic)}).click();
  await expect(visitor.getByText("직원 인계 · 신청 후 20분 내 수령")).toBeVisible();
  await button(visitor,"함께 빌릴 물품").click();
  await visitor.getByRole("option",{name:new RegExp(stand)}).click();
  await visitor.locator('[name="quantity"]').fill("2");
  await fill(visitor,"연계 신청",false);
  await visitor.getByRole("checkbox").check();
  await button(visitor,"물품 대여 신청").click();
  await expect(visitor.getByRole("heading",{name:"물품 대여 · 수령 대기"})).toBeVisible();
  await expect(visitor.locator(".application-details")).toContainText("후문 반납함");
  await expect(visitor.locator(".application-details")).toContainText(stand+" 1개");
  await page.reload();
  await button(page,"물품 대여").click();
  const row=page.getByRole("row").filter({hasText:mic}).filter({hasText:stand});
  for(const step of ["대여 처리","반납 처리"]){
    await button(row,step).click();
    await button(dialog(page,step),step).click();
    await expect(dialog(page,step)).toHaveCount(0);
    await button(visitor,"신청 상태 새로고침").click();
    await expect(visitor.getByRole("heading",{name:"물품 대여 · "+(step==="대여 처리"?"대여 중":"반납 완료")})).toBeVisible();
  }
  await visitor.close();
});

test("권장 인원과 실제 수용 상한을 나누고 초과 신청만 승인 대기로 보낸다",async({page,browser})=>{
  const place="한도 확인실";
  await asset(page,"장소",place);
  const url=await portal(page);
  await button(page,"장소 대관").click();
  const label="예약 시간·제한 설정";
  await button(page,label).click();
  const editor=dialog(page,label);
  await button(editor,"적용 범위").click();
  await page.getByRole("option",{name:place,exact:true}).click();
  await editor.getByLabel("이 장소에 별도 규칙 적용").check();
  await editor.getByLabel("담당자 승인 없이 즉시 확정").check();
  await editor.locator("summary").filter({hasText:"인원과 전후 준비 시간"}).click();
  await button(editor,"인원 기준").click();
  await page.getByRole("option",{name:"권장 인원으로 안내",exact:true}).click();
  await editor.getByLabel("수용 상한 (명)").fill("8");
  await editor.getByLabel("신청 인원이 권장 인원을 넘으면 담당자 승인").check();
  await editor.locator("summary").filter({hasText:"취소와 변경"}).click();
  await editor.getByLabel("취소 후 재개방까지 (분)").fill("5");
  await editor.getByLabel("같은 회원의 재신청 대기 (분)").fill("20");
  for(const width of [1366,768,390,320]){
    await page.setViewportSize({width,height:832});
    expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  }
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  const visitor=await browser.newPage({viewport:{width:360,height:764}});
  try {
    await visitor.goto(url);
    await button(visitor,"장소 대관").click();
    await button(visitor,"대관 장소").click();
    await visitor.getByRole("option",{name:place+" · 권장 4명"}).click();
    await expect(visitor.getByText("취소한 자리는 5분 후에 다시 열려요.")).toBeVisible();
    await expect(visitor.getByText("회원이 직접 취소하면 같은 시간대에 20분 후부터 다시 신청할 수 있어요.")).toBeVisible();
    const amount=visitor.locator('input[name="quantity"]');
    await expect(amount).toHaveAttribute("max","8");
    await amount.fill("4");
    await expect(visitor.locator(".booking-guidance")).toContainText("즉시 확정");
    await amount.fill("5");
    await expect(visitor.locator(".booking-guidance")).toContainText("담당자 승인 후 확정");
    await amount.fill("9");
    expect(await amount.evaluate(el=>(el as HTMLInputElement).validity.rangeOverflow)).toBe(true);
    expect(await visitor.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  } finally {
    await visitor.close();
  }
});

test("장소별 예약 시간, 제한 구간과 모바일 즉시 확정·취소",async({page,browser})=>{
  const place="예약 시간 검증실";
  await asset(page,"장소",place);
  const url=await portal(page);
  await button(page,"장소 대관").click();
  const label="예약 시간·제한 설정";
  await button(page,label).click();
  const editor=dialog(page,label);
  await button(editor,"적용 범위").click();
  await page.getByRole("option",{name:place,exact:true}).click();
  await editor.getByLabel("이 장소에 별도 규칙 적용").check();
  await editor.getByLabel("담당자 승인 없이 즉시 확정").check();
  await editor.getByLabel("당일 예약 허용").uncheck();
  await editor.getByLabel("월요일 시작").fill("10:00");
  await editor.getByLabel("최대 이용 시간 (분)").fill("120");
  await button(editor,"휴관·점검 추가").click();
  await editor.getByLabel("제한 1 사유").fill("비공개 내부 회의");
  await editor.getByLabel("제한 1 시작").fill("10:00");
  await editor.getByLabel("제한 1 종료").fill("12:00");
  for(const width of [1366,768,390,320]){
    await page.setViewportSize({width,height:800});
    expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    expect(await editor.getByLabel("담당자 승인 없이 즉시 확정").evaluate(input=>input.getBoundingClientRect().width)).toBeGreaterThanOrEqual(17);
  }
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  await page.setViewportSize({width:1280,height:820});
  await button(page,label).click();
  await button(editor,"적용 범위").click();
  await page.getByRole("option",{name:place,exact:true}).click();
  await expect(editor.getByLabel("제한 1 사유")).toHaveValue("비공개 내부 회의");
  await expect(editor.getByLabel("월요일 시작")).toHaveValue("10:00");
  await page.keyboard.press("Escape");
  const visitor=await browser.newPage({viewport:{width:360,height:764}});
  await visitor.goto(url);
  await button(visitor,"장소 대관").click();
  await button(visitor,"대관 장소").click();
  await visitor.getByRole("option",{name:new RegExp(place)}).click();
  await expect(visitor.locator(".booking-guidance")).toContainText("즉시 확정");
  await expect(visitor.locator("body")).not.toContainText("비공개 내부 회의");
  await button(visitor,"시작 시간").click();
  await visitor.getByRole("option").first().click();
  await button(visitor,"종료 시간").click();
  await expect(visitor.getByRole("option")).toHaveCount(4);
  await expect(visitor.getByRole("option").first()).toContainText("30분");
  await visitor.getByRole("option").last().click();
  expect(await visitor.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await fill(visitor,"예약 가능 시간",false);
  await visitor.getByRole("checkbox").check();
  await button(visitor,"장소 대관 신청").click();
  await expect(visitor.getByRole("heading",{name:"장소 대관 · 승인"})).toBeVisible();
  await expect(visitor.getByText("취소 마감")).toBeVisible();
  await button(visitor,"신청 취소").click();
  await visitor.getByRole("dialog").getByRole("button",{name:"신청 취소",exact:true}).click();
  await expect(visitor.getByRole("heading",{name:"장소 대관 · 취소"})).toBeVisible();
  await visitor.close();
});

test("시간을 줄일 때 겹치는 기존 예약은 별도 확인 후 보존한다",async({page,browser})=>{
  const place="일정 변경 검증실";
  await asset(page,"장소",place);
  const url=await portal(page);
  await button(page,"장소 대관").click();
  const label="예약 시간·제한 설정";
  const editor=dialog(page,label);
  async function open(){
    await button(page,label).click();
    await button(editor,"적용 범위").click();
    await page.getByRole("option",{name:place,exact:true}).click();
  }
  await open();
  await editor.getByLabel("이 장소에 별도 규칙 적용").check();
  await editor.getByLabel("담당자 승인 없이 즉시 확정").check();
  await editor.getByLabel("당일 예약 허용").uncheck();
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  const visitor=await browser.newPage({viewport:{width:360,height:764}});
  try{
    await visitor.goto(url);
    await button(visitor,"장소 대관").click();
    await button(visitor,"대관 장소").click();
    await visitor.getByRole("option",{name:new RegExp(place)}).click();
    await button(visitor,"시작 시간").click();
    await visitor.getByRole("option").first().click();
    await button(visitor,"종료 시간").click();
    await visitor.getByRole("option").first().click();
    await fill(visitor,"기존 예약 지킴",false);
    await visitor.getByRole("checkbox").check();
    await button(visitor,"장소 대관 신청").click();
    await expect(visitor.getByRole("heading",{name:"장소 대관 · 승인"})).toBeVisible();
    await open();
    await expect(editor.getByLabel("이 장소에 별도 규칙 적용")).toBeChecked();
    for(const input of await editor.locator(".policy-week input[aria-label$='요일 시작']").all())await input.fill("11:00");
    await page.setViewportSize({width:320,height:720});
    const review=dialog(page,"기존 예약과 겹칩니다");
    await button(editor,"저장").click();
    await expect(review).toContainText(place);
    await expect(review).not.toContainText("기존 예약 지킴");
    expect(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await button(review,"취소").click();
    await expect(editor.getByLabel("월요일 시작")).toHaveValue("11:00");
    await button(editor,"저장").click();
    await button(review,"예약 유지하고 저장").click();
    await expect(review.getByRole("alert")).toContainText("기존 예약 유지 여부");
    await review.getByRole("checkbox").check();
    await button(review,"예약 유지하고 저장").click();
    await expect(review).toHaveCount(0);
    await expect(editor).toHaveCount(0);
    await button(visitor,"신청 취소").click();
    await button(visitor.getByRole("dialog"),"신청 취소").click();
    await expect(visitor.getByRole("heading",{name:"장소 대관 · 취소"})).toBeVisible();
  }finally{
    await visitor.close();
  }
});

test("수요일 휴게 기간 중 한 주만 풀고 다른 요일과 중복 예외를 막는다",async({page})=>{
  const place="수요일 세미나실";
  await asset(page,"장소",place);
  await button(page,"장소 대관").click();
  const label="예약 시간·제한 설정";
  const editor=dialog(page,label);
  async function open(){
    await button(page,label).click();
    await button(editor,"적용 범위").click();
    await page.getByRole("option",{name:place,exact:true}).click();
  }
  await open();
  await editor.getByLabel("이 장소에 별도 규칙 적용").check();
  const expand=async(title:string)=>editor.locator("summary").filter({hasText:title}).click();
  await expand("매주 반복");
  await button(editor,"휴게 시간 추가").click();
  await button(editor,"휴게 시간 1 요일").click();
  await page.getByRole("option",{name:"수요일",exact:true}).click();
  await editor.getByLabel("휴게 시간 1 시작",{exact:true}).fill("15:00");
  await editor.getByLabel("휴게 시간 1 종료",{exact:true}).fill("17:00");
  await page.setViewportSize({width:320,height:740});
  await expand("반복 기간과 예외일");
  const start="휴게 시간 1 시작일",end="휴게 시간 1 종료일",except="휴게 시간 1 예외일 추가";
  await button(editor,start).click();
  const dates=await dialog(page,start).locator(".calendar-days button:not([data-outside])")
    .evaluateAll(days=>days.map(d=>d.getAttribute("aria-label")||""));
  const [first,skip,last,beyond]=dates.filter(v=>v.endsWith("수요일"));
  const thurs=dates.find(v=>v.endsWith("목요일"));
  if(!first||!skip||!last||!beyond||!thurs)throw Error("달력에 표시된 날짜가 부족합니다.");
  await button(dialog(page,start),first).click();
  await button(editor,end).click();
  await button(dialog(page,end),last).click();
  await button(editor,except).click();
  await expect(button(dialog(page,except),thurs)).toBeDisabled();
  await expect(button(dialog(page,except),beyond)).toBeDisabled();
  await button(dialog(page,except),skip).click();
  expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  await page.setViewportSize({width:1280,height:864});
  await open();
  await expand("매주 반복");
  await expand("반복 기간과 예외일");
  await expect(editor).toContainText(skip.slice(0,10));
  await button(editor,except).click();
  await expect(button(dialog(page,except),skip)).toBeDisabled();
  await expect(button(dialog(page,except),last)).toBeEnabled();
  await page.keyboard.press("Escape");
  await button(editor,"휴게 시간 1 예외일 "+skip.slice(0,10)+" 삭제").click();
  await button(editor,start+" 해제").click();
  await button(editor,end+" 해제").click();
  await expect(editor).toContainText("매주 적용");
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
});

test("시작 시각을 30분 간격으로 열고 이용 시간은 45분이나 90분으로 제한한다",async({page,browser})=>{
  const place="활동 교실";
  await asset(page,"장소",place);
  const url=await portal(page);
  await button(page,"장소 대관").click();
  const label="예약 시간·제한 설정";
  const editor=dialog(page,label);
  async function open(){
    await button(page,label).click();
    await button(editor,"적용 범위").click();
    await page.getByRole("option",{name:place,exact:true}).click();
  }
  await open();
  await editor.getByLabel("이 장소에 별도 규칙 적용").check();
  await expect(button(editor,"예약 시작 간격")).toHaveText("예약 단위와 동일");
  await button(editor,"예약 단위").click();
  await page.getByRole("option",{name:"45분",exact:true}).click();
  await button(editor,"예약 시작 간격").click();
  await page.getByRole("option",{name:"30분",exact:true}).click();
  await editor.getByLabel("당일 예약 허용").uncheck();
  await editor.getByLabel("최대 이용 시간 (분)").fill("90");
  await expect(editor).toContainText("운영 시작부터 30분마다 예약을 시작할 수 있고, 이용 시간은 45분씩");
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  await open();
  await expect(button(editor,"예약 시작 간격")).toHaveText("30분");
  await expect(button(editor,"예약 단위")).toHaveText("45분");
  await page.keyboard.press("Escape");
  const visitor=await browser.newPage({viewport:{width:360,height:764}});
  try{
    await visitor.goto(url);
    await button(visitor,"장소 대관").click();
    await button(visitor,"대관 장소").click();
    await visitor.getByRole("option",{name:new RegExp(place)}).click();
    await expect(visitor.locator(".booking-guidance")).toContainText("시작 30분 간격 · 이용 45분 단위");
    await button(visitor,"시작 시간").click();
    await expect(visitor.getByRole("option").nth(1)).toContainText("09:30");
    await visitor.getByRole("option").nth(1).click();
    await button(visitor,"종료 시간").click();
    await expect(visitor.getByRole("option")).toHaveCount(2);
    await expect(visitor.getByRole("option").first()).toContainText("10:15");
    await expect(visitor.getByRole("option").last()).toContainText("11:00");
  }finally{
    await visitor.close();
  }
});

test("현장 입장 종료 기준과 남은 시간의 하한을 장소마다 관리한다",async({page})=>{
  const place="시간표 확인실";
  await asset(page,"장소",place);
  await button(page,"장소 대관").click();
  const label="예약 시간·제한 설정";
  const editor=dialog(page,label);
  async function open(){
    await button(page,label).click();
    await button(editor,"적용 범위").click();
    await page.getByRole("option",{name:place,exact:true}).click();
  }
  await open();
  await editor.getByLabel("이 장소에 별도 규칙 적용").check();
  await expect(button(editor,"예약 단위")).toHaveText("30분");
  await editor.getByLabel("담당자 승인 없이 즉시 확정").check();
  await editor.getByLabel("키오스크에서 빈 장소 즉시 이용 허용").check();
  await button(editor,"이용 종료 기준").click();
  await page.getByRole("option",{name:"이용자가 두 방식 중 선택",exact:true}).click();
  await editor.getByLabel("최소 현장 이용 시간 (분)").fill("10");
  for(const width of [1366,768,390,320]){
    await page.setViewportSize({width,height:820});
    expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  }
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  await open();
  await expect(button(editor,"이용 종료 기준")).toHaveText("이용자가 두 방식 중 선택");
  await expect(editor.getByLabel("최소 현장 이용 시간 (분)")).toHaveValue("10");
  await page.keyboard.press("Escape");
});

test("규칙을 저장하기 전 가상 신청의 수량과 비용을 확인하고 다음 가능 시간을 선택한다",async({page,browser})=>{
  const room="규칙 점검실";
  await asset(page,"장소",room);
  const url=await portal(page);
  const user=await browser.newPage({viewport:{width:320,height:700}});
  await user.goto(url);
  await expect(button(user,"장소 대관")).toBeVisible();
  await button(page,"장소 대관").click();
  const label="예약 시간·제한 설정";
  await button(page,label).click();
  const editor=dialog(page,label);
  await button(editor,"적용 범위").click();
  await page.getByRole("option",{name:room,exact:true}).click();
  await editor.getByLabel("이 장소에 별도 규칙 적용").check();
  await button(editor,"예약 단위").click();
  await page.getByRole("option",{name:"60분",exact:true}).click();
  await editor.getByLabel("당일 예약 허용").uncheck();
  await editor.getByLabel("담당자 승인 없이 즉시 확정").check();
  await editor.getByLabel("일요일",{exact:true}).check();
  await editor.locator("summary").filter({hasText:"예상 요금과 보증금"}).click();
  await editor.getByLabel("이용 요금 (원)").fill("3000");
  await editor.getByLabel("이용 요금과 보증금을").check();
  await page.setViewportSize({width:320,height:740});
  await button(editor,"저장 전 점검").click();
  const preview=dialog(page,"저장 전 규칙 점검");
  await preview.getByLabel("이용 인원").fill("5");
  await button(preview,"조건 점검").click();
  await expect(preview).toContainText("신청 제한");
  await preview.getByLabel("이용 인원").fill("2");
  await expect(preview).not.toContainText("신청 제한");
  await button(preview,"조건 점검").click();
  await expect(preview).toContainText("신청 가능");
  await expect(preview).toContainText("6,000원");
  expect(await preview.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(editor).toBeVisible();
  await user.reload();
  const choose=async()=>{
    await button(user,"장소 대관").click();
    await button(user,"대관 장소").click();
    await user.getByRole("option",{name:new RegExp(room)}).click();
  };
  await choose();
  await expect(user.getByRole("button",{name:/^시작 일시(?: · |$)/})).toBeVisible();
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  await user.reload();
  await choose();
  await user.locator('[name="quantity"]').fill("2");
  await button(user,"시작 시간").click();
  await user.getByRole("option").first().click();
  await button(user,"종료 시간").click();
  await user.getByRole("option").nth(1).click();
  const original=await user.locator('[name="booking-day"]').inputValue();
  await button(user,"다음 가능 시간 찾기").click();
  await expect(user.locator(".booking-alternate")).toContainText("120분");
  await button(user,"이 시간 선택").click();
  await expect(user.locator('[name="booking-day"]')).not.toHaveValue(original);
  await expect(button(user,"종료 시간")).toContainText("120분");
  expect(await user.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await fill(user,"다음 날 신청",false);
  await user.getByRole("checkbox").check();
  await button(user,"장소 대관 신청").click();
  await expect(user.getByRole("heading",{name:"장소 대관 · 승인"})).toBeVisible();
  await expect(user.locator(".application-details")).toContainText("6,000원");
  await user.close();
});

test("예약 대여의 시간표, 요금, 동의와 인원 변경을 모바일에서 확인한다",async({page,browser})=>{
  const item="예약용 카메라";
  await asset(page,"물품",item);
  const url=await portal(page);
  await button(page,"물품 대여").click();
  const label="물품별 대여·수령 설정";
  await button(page,label).click();
  const editor=dialog(page,label);
  await button(editor,"물품 선택").click();
  await page.getByRole("option",{name:new RegExp(item)}).click();
  await editor.getByLabel("이 물품에 별도 대여 규칙 적용").check();
  await button(editor,"대여 방식").click();
  await page.getByRole("option",{name:"시간 예약 대여",exact:true}).click();
  await editor.getByLabel("1회 대여 한도 (개)").fill("3");
  await editor.getByLabel("수령 장소").fill("자료실");
  await editor.getByLabel("반납 장소").fill("안내실");
  await editor.getByLabel("최소 이용 시간 (분)").fill("120");
  await editor.getByLabel("당일 예약 허용").uncheck();
  await editor.getByLabel("담당자 승인 없이 즉시 확정").check();
  const expand=async(title:string)=>editor.locator("summary").filter({hasText:title}).click();
  await expand("매주 반복");
  await button(editor,"휴게 시간 추가").click();
  await button(editor,"휴게 시간 1 요일").click();
  await page.getByRole("option",{name:"금요일",exact:true}).click();
  await expand("취소와 변경");
  await editor.getByLabel("변경 가능 횟수").fill("1");
  await editor.getByLabel("변경 시 담당자 재승인 필요").uncheck();
  await expand("예상 요금과 보증금");
  await editor.getByLabel("이용 요금 (원)").fill("2000");
  await editor.getByLabel("요금 단위 (분)").fill("60");
  await editor.getByLabel("보증금 (원)").fill("3000");
  await editor.getByLabel("이용 요금과 보증금을").check();
  await expand("이용 안내와 필수 동의");
  await editor.getByLabel("필수 동의 내용").fill("구성품을 모두 반납해 주세요.");
  await page.setViewportSize({width:320,height:704});
  expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  const user=await browser.newPage({viewport:{width:360,height:740}});
  await user.goto(url);
  await button(user,"물품 대여").click();
  await button(user,"대여 물품").click();
  await user.getByRole("option",{name:new RegExp(item)}).click();
  await button(user,"시작 시간").click();
  await user.getByRole("option").first().click();
  await expect(button(user,"종료 시간")).toContainText("120분");
  await expect(user.locator(".booking-fee")).toContainText("4,000원");
  await fill(user,"시간 지정",false);
  await user.getByLabel("개인정보 수집·이용에 동의합니다.").check();
  await button(user,"물품 대여 신청").click();
  await expect(user.getByRole("main").getByRole("alert")).toContainText("필수 항목");
  await user.getByLabel(item+" 이용 조건").check();
  await button(user,"물품 대여 신청").click();
  await expect(user.getByRole("heading",{name:"물품 대여 · 수령 대기"})).toBeVisible();
  await expect(user.locator(".application-details")).toContainText("3,000원");
  await button(user,"예약 변경").click();
  const adjust=dialog(user,"예약 변경");
  await adjust.getByLabel("대여 수량").fill("2");
  await button(adjust,"예약 변경").click();
  await expect(adjust).toHaveCount(0);
  await expect(user.locator(".application-details")).toContainText("8,000원");
  await expect(user.locator(".application-details")).toContainText("6,000원");
  await expect(button(user,"예약 변경")).toHaveCount(0);
  expect(await user.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await user.close();
});

test("셀프 대여 연장과 직접 반납은 설정한 횟수 안에서만 가능하다",async({page,browser})=>{
  const item="현장 탁구채";
  await asset(page,"물품",item);
  const url=await portal(page);
  await button(page,"물품 대여").click();
  const label="물품별 대여·수령 설정";
  await button(page,label).click();
  const editor=dialog(page,label);
  await button(editor,"물품 선택").click();
  await page.getByRole("option",{name:new RegExp(item)}).click();
  await editor.getByLabel("이 물품에 별도 대여 규칙 적용").check();
  await editor.getByLabel("수령 장소").fill("자료실");
  await editor.getByLabel("반납 장소").fill("안내실");
  await editor.getByLabel("셀프 대여 허용").check();
  await editor.locator("summary").filter({hasText:"승인과 수령"}).click();
  await editor.getByLabel("신청자가 직접 반납 처리").check();
  await editor.locator("summary").filter({hasText:"이용 연장"}).click();
  await editor.getByLabel("연장 허용 횟수").fill("1");
  await editor.getByLabel("1회 연장 시간").fill("20");
  await editor.getByLabel("신청자가 직접 연장 가능").check();
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  const user=await browser.newPage({viewport:{width:320,height:720}});
  await user.goto(url);
  await button(user,"물품 대여").click();
  await button(user,"대여 물품").click();
  await user.getByRole("option",{name:new RegExp(item)}).click();
  await fill(user,"셀프 연장",false);
  await user.getByRole("checkbox").check();
  await button(user,"물품 대여 신청").click();
  for(const step of ["이용 연장","반납 확인"]){
    await button(user,step).click();
    await button(dialog(user,step),step).click();
    await expect(dialog(user,step)).toHaveCount(0);
    await expect(button(user,step)).toHaveCount(0);
  }
  await expect(user.getByRole("heading",{name:"물품 대여 · 반납 완료"})).toBeVisible();
  await user.close();
});

test("수집 항목 미리보기와 미수집 연락처가 실제 모바일 대관 신청서에 반영됨",async({page,browser})=>{
  const place="수집 설정 연습실";
  await asset(page,"장소",place);
  const url=await portal(page);
  await page.getByRole("link",{name:"수집 항목 설정",exact:true}).click();
  await page.locator(".intake-row").filter({hasText:"장소 대관"}).click();
  const settings=dialog(page,"장소 대관 항목 설정");
  await button(settings,"연락처").click();
  await page.getByRole("option",{name:"미수집",exact:true}).click();
  await button(settings,"신청자 이름").click();
  await page.getByRole("option",{name:"선택",exact:true}).click();
  await settings.getByLabel("작성 안내 (선택)").fill("안내 데스크에서 열쇠를 받아 주세요.");
  await addTemplate(settings,"이메일");
  await settings.getByLabel("도움말 (선택)").last().fill("회신용 주소를 적어 주세요.");
  await settings.getByLabel("필수",{exact:true}).last().check();
  await button(settings,"미리보기").click();
  const preview=dialog(page,"수집 항목 미리보기");
  await expect(preview).toContainText("회신용 주소");
  await expect(preview.locator('[name=phone]')).toHaveCount(0);
  await expect(preview.getByLabel("신청자 이름 (선택)")).toBeVisible();
  await preview.locator('input[type=email]').fill("preview@example.org");
  await page.keyboard.press("Escape");
  await button(settings,"저장").click();
  await expect(settings).toHaveCount(0);
  await expect(page.locator(".intake-row").filter({hasText:"장소 대관"})).toContainText("연락처 미수집");
  const user=await browser.newPage({viewport:{width:360,height:780}});
  await user.goto(url);
  await button(user,"장소 대관").click();
  await button(user,"대관 장소").click();
  await user.getByRole("option",{name:new RegExp(place)}).click();
  await expect(user.getByText("안내 데스크에서 열쇠를 받아 주세요.")).toBeVisible();
  await expect(user.locator('[name=phone]')).toHaveCount(0);
  await expect(user.locator('input[type=email]')).toHaveValue("");
  await user.getByRole("checkbox").check();
  await button(user,"장소 대관 신청").click();
  await expect(user.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(user.locator('input[type=email]')).toBeFocused();
  await user.locator('input[type=email]').fill("reply@example.org");
  await button(user,"장소 대관 신청").click();
  await expect(user.getByRole("heading",{name:"장소 대관 · 승인 대기"})).toBeVisible();
  await user.close();
  await page.getByRole("link",{name:"신청 관리",exact:true}).click();
  await button(page,"장소 대관").click();
  const row=page.getByRole("row").filter({hasText:place});
  await expect(row).toContainText("이름 미수집");
  await button(row,"상세").click();
  await button(page,"연락처·상세 정보 확인").click();
  await expect(page.getByRole("dialog")).toContainText("reply@example.org");
  await expect(page.getByRole("dialog")).not.toContainText("preview@example.org");
});

test("동반자 규칙과 일회용 참여 번호를 모바일 신청서와 관리자 명단에 반영한다",async({page,browser})=>{
  const place="동반 신청 세미나실";
  await asset(page,"장소",place);
  const url=await portal(page);
  await button(page,"장소 대관").click();
  const label="예약 시간·제한 설정";
  const editor=dialog(page,label);
  await button(page,label).click();
  await button(editor,"적용 범위").click();
  await page.getByRole("option",{name:place,exact:true}).click();
  await editor.getByLabel("이 장소에 별도 규칙 적용").check();
  await editor.getByLabel("당일 예약 허용").uncheck();
  await editor.locator("summary").filter({hasText:"동반자 명단"}).click();
  await button(editor,"동반자 확인 방법").click();
  await page.getByRole("option",{name:"회원·비회원 혼합"}).click();
  await editor.getByLabel("최대 동반자 수").fill("3");
  await editor.getByLabel("인솔자는 회원 확인 필수").check();
  await editor.getByLabel("예약 후 동반자 교체 허용").check();
  await editor.getByLabel("직접 교체 마감 (시작 전 분)").fill("120");
  await editor.getByRole("group",{name:"청소년 수집 항목"}).getByLabel("이름").check();
  await page.setViewportSize({width:360,height:780});
  expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  await page.setViewportSize({width:1280,height:840});
  const companion=await approvedMember(page,browser);
  const user=await browser.newPage({viewport:{width:360,height:780}});
  try{
    await button(companion,"동반 참여 번호").click();
    const pass=dialog(companion,"동반 참여 번호");
    await button(pass,"동반 참여 역할").click();
    await companion.getByRole("option",{name:"인솔자",exact:true}).click();
    await pass.getByRole("checkbox").check();
    await button(pass,"번호 발급").click();
    await expect(pass.getByRole("button",{name:"미사용 번호 취소"})).toBeVisible();
    const code=(await pass.locator("strong").innerText()).replace(/\s/g,"");
    expect(code).toMatch(/^\d{12}$/);
    await user.goto(url);
    await button(user,"장소 대관").click();
    await button(user,"대관 장소").click();
    await user.getByRole("option",{name:new RegExp(place)}).click();
    const quantity=user.locator('[name="quantity"]');
    await expect(quantity).toHaveAttribute("max","4");
    await quantity.fill("4");
    await user.locator("[name=guest_2_name]").fill("삭제할 이름");
    await quantity.fill("3");
    await expect(user.locator("[name=guest_2_name]")).toHaveCount(0);
    await button(user,"동반자 1 역할").click();
    await user.getByRole("option",{name:"인솔자",exact:true}).click();
    await expect(user.locator("[name=guest_0_name]")).toHaveCount(0);
    await user.locator("[name=guest_0_code]").fill(code);
    await button(user,"동반자 2 역할").click();
    await user.getByRole("option",{name:"청소년",exact:true}).click();
    await user.locator("[name=guest_1_name]").fill("신청 동반인");
    await button(user,"동반자 2 연령대").click();
    await user.getByRole("option",{name:"13~15세"}).click();
    await user.locator("[name=party_confirmed]").check();
    for(const label of ["시작 시간","종료 시간"]){
      await button(user,label).click();
      await user.getByRole("option").first().click();
    }
    // The intake settings scenario replaces phone with required email in this tenant.
    const email=user.locator('input[type=email]');
    if(await email.count()){
      await expect(user.locator('[name=phone]')).toHaveCount(0);
      await user.getByLabel("신청자 이름").fill("동반 신청 확인용");
      await email.fill("party@example.org");
    }else{
      await fill(user,"동반 신청 확인용",false);
    }
    await user.locator("[name=agree]").check();
    expect(await user.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await button(user,"장소 대관 신청").click();
    await expect(user.getByRole("heading",{name:/장소 대관 · (승인 대기|승인)/})).toBeVisible();
    await page.getByRole("link",{name:"신청 관리",exact:true}).click();
    await button(page,"장소 대관").click();
    const row=page.getByRole("row").filter({hasText:"동반 신청 확인용"});
    await button(row,"상세").click();
    await expect(page.getByRole("dialog")).not.toContainText("신청 동반인");
    await button(page,"연락처·상세 정보 확인").click();
    for(const text of ["신청 동반인","13~15세","인솔자","회원 확인","홍길동"])
      await expect(page.getByRole("dialog")).toContainText(text);
    for(const text of ["삭제할 이름",code])await expect(page.getByRole("dialog")).not.toContainText(text);
    await expectExcel(page,"대관 동반자");
    await button(user,"동반자 변경").click();
    const update=dialog(user,"동반자 변경");
    await expect(update).not.toContainText("신청 동반인");
    await update.locator("[name=guest_0_name]").fill("교체한 동반자");
    await update.locator("[name=guest_1_name]").fill("두 번째 수정");
    await update.locator("[name=party_confirmed]").check();
    await button(update,"동반자 변경").click();
    await expect(update).toHaveCount(0);
    await page.keyboard.press("Escape");
    await button(row,"상세").click();
    await button(page,"연락처·상세 정보 확인").click();
    await expect(page.getByRole("dialog")).toContainText("교체한 동반자");
    await expect(page.getByRole("dialog")).not.toContainText("신청 동반인");
  }finally{
    await user.close();await companion.close();
  }
});

async function approvedMember(page:Page,browser:Browser|BrowserContext,login="reader"+Date.now(),password=crypto.randomUUID(),track=false){
  await page.getByRole("link",{name:"사용자",exact:true}).click();
  // Also exercise the required field when running this test without the editor suite.
  await button(page,"회원가입 항목 설정").click();
  const fields=dialog(page,"회원가입 항목 설정");
  await button(fields,"자주 쓰는 항목").click();
  const residence=fields.getByRole("listbox",{name:"자주 쓰는 항목"}).getByRole("option",{name:"거주지",exact:true});
  await expect(residence).toBeVisible();
  if(await residence.isEnabled())await residence.click(); else await page.keyboard.press("Escape");
  await fields.locator('fieldset').filter({has:page.locator('input[value="거주지"]')}).getByLabel("필수").check();
  await button(fields,"저장").click();
  await expect(fields).toHaveCount(0);
  await button(page,"회원 웹 관리").click();
  await button(page,"회원 웹 설정").click();
  await page.getByLabel("회원가입 신청 받기").check();
  if(track) await page.getByLabel("방문 안내 (선택)").fill("2층 회원 안내 데스크");
  await button(page,"설정 저장").click();
  await expect(page.getByText("가입 접수 중",{exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  const web=await browser.newPage();
  await web.setViewportSize({width:360,height:780});
  const url="/member?org="+process.env.FP_TEST_ORGANIZATION;
  await web.goto(url);
  await button(web,"회원가입").click();
  await web.getByLabel("아이디",{exact:true}).fill(login);
  await web.locator("input[name=password]").fill(password);
  await web.getByLabel("이름",{exact:true}).fill("홍길동");
  const area=web.getByLabel("거주지",{exact:true});
  await expect(area).toBeVisible();
  await web.getByLabel("개인정보 수집·이용에 동의").check();
  await button(web,"가입 신청").click();
  await expect(web.getByText("필수 정보와 입력 형식을 확인해 주세요.")).toBeVisible();
  await expect(area).toBeFocused();
  await area.fill("테스트구");
  await button(web,"가입 신청").click();
  await expect(web.getByRole("status").filter({hasText:"가입 신청을 받았습니다"})).toBeVisible();
  await button(page,"회원 웹 관리").click();
  if(track){
    const code=await web.locator(".receipt-proof .copy-value span").innerText();
    await button(page,"보완 안내").click();
    await button(page,"보완 항목").click();
    await page.getByRole("option",{name:"가입자 본인 확인",exact:true}).click();
    await button(page,"안내 저장").click();
    await expect(button(page,"보완 요청 중")).toBeVisible();
    await web.reload();
    await button(web,"가입 신청 확인").click();
    await web.getByLabel("가입 확인 코드",{exact:true}).fill(code);
    await button(web,"상태 확인").click();
    await expect(web.getByText("보완 요청 · 가입자 본인 확인")).toBeVisible();
    await expect(web.getByText("2층 회원 안내 데스크",{exact:true})).toBeVisible();
    await button(web,"로그인으로").click();
  }
  await button(page,"검토").click();
  const approve=dialog(page,"회원가입 승인");
  await expect(approve.getByText(login,{exact:true})).toBeVisible();
  await approve.getByLabel("신청자 본인과 사용자 정보를 확인했습니다.").check();
  await button(approve,"가입 승인").click();
  await expect(approve).toHaveCount(0);
  await page.keyboard.press("Escape");
  await web.getByLabel("아이디",{exact:true}).fill(login);
  await web.locator("input[name=password]").fill(password);
  await expect(web.getByRole("checkbox",{name:"자동 로그인"})).toBeChecked();
  await button(web,"로그인").click();
  await expect(web.getByText("홍길동님",{exact:true})).toBeVisible();
  expect((await web.context().cookies()).find(c=>c.name==="mvpass_member")?.expires).toBeGreaterThan(0);
  return web;
}

test("회원 웹 신청 승인과 QR 발급, 대여 신청·취소 및 로그아웃",async({page,browser})=>{
  test.setTimeout(55000);
  const item="회원용 미러리스";
  await asset(page,"물품",item);
  const web=await approvedMember(page,browser,undefined,undefined,true);
  await button(web,"출석 내역").click();
  await expect(dialog(web,"출석·이용 내역")).toBeVisible();
  await web.keyboard.press("Escape");
  await button(web,"QR 생성").click();
  const qr=dialog(web,"회원 QR");
  const image=qr.getByRole("img",{name:"키오스크에 보여 줄 회원 QR 코드"});
  await expect(image).toBeVisible();
  const path=await image.locator("path").getAttribute("d");
  await expect(image.locator("rect")).toHaveAttribute("fill","white");
  await expect(image.locator("path")).toHaveAttribute("fill","black");
  await expect(image).toHaveAttribute("shape-rendering","crispEdges");
  const original=web.viewportSize()!;
  const sizes = [[320,568,275],[390,844,340],[844,390,261],[568,320,200],[1024,768,395]] as const;
  for(const [width,height,minimum] of sizes){
    await web.setViewportSize({width,height});
    await expect(image).toBeInViewport({ratio:0.999});
    const box=(await image.boundingBox())!;
    expect(Math.abs(box.width-box.height)).toBeLessThan(1);
    expect(box.width).toBeGreaterThanOrEqual(minimum);
    await expect(qr.locator("header").getByRole("button",{name:"닫기"})).toBeInViewport();
    await expect(button(qr,"QR 다시 발급")).toBeInViewport();
  }
  await web.setViewportSize(original);
  await button(qr,"QR 다시 발급").click();
  await expect(image.locator("path")).not.toHaveAttribute("d",path!);
  await web.keyboard.press("Escape");
  await expect(qr).toHaveCount(0);
  await button(web,"물품 대여").click();
  await expect(web.getByLabel("신청자 이름")).toHaveCount(0);
  await expect(button(web,"물품 대여 신청")).toHaveCount(0);
  await web.getByRole("searchbox",{name:"물품 이름 검색"}).fill(item);
  await web.getByRole("button",{name:new RegExp(item)}).click();
  await expect(web.getByRole("heading",{name:item})).toBeVisible();
  await web.goBack();
  await expect(web.getByRole("searchbox",{name:"물품 이름 검색"})).toHaveValue(item);
  await web.getByRole("button",{name:new RegExp(item)}).click();
  await expect(web.getByLabel("신청자 이름")).toHaveValue("홍길동");
  await web.getByLabel("연락처",{exact:true}).fill("01000000000");
  await web.getByLabel("개인정보 수집·이용에 동의").check();
  await button(web,"물품 대여 신청").click();
  const result=web.getByRole("dialog",{name:/물품 대여 ·/});
  await expect(result).toBeVisible();
  await web.keyboard.press("Escape");
  await web.reload();
  const entry=web.locator(".member-history details").filter({hasText:item});
  await entry.locator("summary").click();
  await button(entry,"신청 취소").click();
  await button(dialog(web,"신청을 취소할까요?"),"신청 취소").click();
  await expect(entry.locator("summary")).toContainText("취소");
  for(const width of [320,390,768,1366]){
    await web.setViewportSize({width,height:750});
    expect(await web.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }
  await button(web,"로그아웃").click();
  await button(dialog(web,"로그아웃할까요?"),"로그아웃").click();
  await expect(button(web,"로그인")).toBeVisible();
  await web.close();
});

test("현장 입장 설정과 모바일 행사 대기 신청, 취소 후 자동 배정",async({page,browser})=>{
  await page.setViewportSize({width:390,height:844});
  await button(page,"현장 입퇴장").click();
  await expect(page.getByText("현재 이용 인원")).toBeVisible();
  await button(page,"입퇴장 설정").click();
  const setup=dialog(page,"현장 입퇴장 설정");
  await setup.getByLabel("회원 입장",{exact:true}).check();
  await setup.getByLabel("비회원 단체 입장").check();
  await setup.getByLabel("단체당 최대 인원 (명)").fill("12");
  await setup.getByLabel("동시 입장 정원 (명)").fill("40");
  await setup.getByLabel("행사 신청자가 직접 참석 확인").check();
  await button(setup,"설정 저장").click();
  await expect(setup).not.toBeVisible();
  await expect(page.getByText("현재 이용 인원").locator("..")).toContainText("40명");
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
  await page.setViewportSize({width:1280,height:860});
  await button(page,"행사 관리").click();
  await button(page,"행사 등록").click();
  const form=dialog(page,"행사 등록");
  await form.getByLabel("행사 이름").fill("소규모 체험 교실");
  await form.getByLabel("행사 장소").fill("준비실");
  await form.getByLabel("참가 정원 (명)").fill("1");
  await form.getByLabel("최대 대기 인원 (명)").fill("1");
  await button(form,"행사 등록").click();
  await expect(form).not.toBeVisible();
  const url=await portal(page);
  const guests=[];
  for(const who of ["첫 신청","대기 신청"]){
    const guest=await browser.newPage({viewport:{width:375,height:812}});
    guests.push(guest);
    await guest.goto(url);
    await button(guest,"행사 신청").click();
    await button(guest,"참여 행사").click();
    await guest.getByRole("option",{name:/소규모 체험 교실/}).click();
    await fill(guest,who,true);
    await guest.getByLabel(/개인정보 수집·이용에 동의합니다/).check();
    if(guests.length===2)await guest.getByLabel(/대기 신청과 빈자리/).check();
    await button(guest,"참가 신청").click();
    await expect(guest.getByRole("heading",{name:guests.length===2?"행사 신청 · 대기 1번":"행사 신청 · 신청 완료"})).toBeVisible();
  }
  if(!guests[0]||!guests[1])throw Error("신청 창 두 개가 필요합니다.");
  await button(guests[0],"신청 취소").click();
  await button(dialog(guests[0],"신청을 취소할까요?"),"신청 취소").click();
  await expect(guests[0].getByRole("heading",{name:"행사 신청 · 취소"})).toBeVisible();
  await guests[1].reload();
  await expect(guests[1].getByRole("heading",{name:"행사 신청 · 신청 완료"})).toBeVisible();
  await Promise.all(guests.map(g=>g.close()));
});

test("운영 현황에서 수령 대기와 반납 임박 물품을 확인하고 처리한다",async({page,browser})=>{
  const item="운영 확인용 카메라";
  await asset(page,"물품",item);
  const url=await portal(page);
  await button(page,"물품 대여").click();
  const label="물품별 대여·수령 설정";
  await button(page,label).click();
  const editor=dialog(page,label);
  await button(editor,"물품 선택").click();
  await page.getByRole("option",{name:new RegExp(item)}).click();
  await editor.getByLabel("이 물품에 별도 대여 규칙 적용").check();
  await editor.getByLabel("대여 시간 (분)").fill("20");
  await editor.getByLabel("수령 장소").fill("안내대");
  await editor.getByLabel("반납 장소").fill("정문");
  await button(editor,"저장").click();
  await expect(editor).toHaveCount(0);
  const visitor=await browser.newPage({viewport:{width:390,height:844}});
  await visitor.goto(url);
  await button(visitor,"물품 대여").click();
  await button(visitor,"대여 물품").click();
  await visitor.getByRole("option",{name:new RegExp(item)}).click();
  await fill(visitor,"표시금지",false);
  await visitor.getByRole("checkbox").check();
  await button(visitor,"물품 대여 신청").click();
  await expect(visitor.getByRole("heading",{name:"물품 대여 · 수령 대기"})).toBeVisible();
  await page.goto("/admin");
  await page.reload();
  const section=page.getByRole("region",{name:"확인이 필요한 신청"});
  const target=section.getByRole("listitem").filter({hasText:item});
  await expect(target).toContainText("수령 대기");
  await expect(section).not.toContainText("표시금지");
  await button(target,"대여 처리").click();
  const pickup=dialog(page,"대여 처리");
  await expect(pickup).toContainText("표시금지");
  await button(pickup,"대여 처리").click();
  await expect(target).toContainText("반납 임박");
  await page.setViewportSize({width:320,height:720});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await button(target,"반납 처리").click();
  await button(dialog(page,"반납 처리"),"반납 처리").click();
  await expect(target).toHaveCount(0);
  await button(visitor,"신청 상태 새로고침").click();
  await expect(visitor.getByRole("heading",{name:"물품 대여 · 반납 완료"})).toBeVisible();
  await visitor.close();
});

test("동아리 가입 심사, 회원 전용 소식과 활동 출석 코드",async({page,browser})=>{
  test.setTimeout(70000);
  const web=await approvedMember(page,browser);
  const name="가을 합주단";
  await page.getByRole("link",{name:"동아리 관리"}).click();
  await button(page,"동아리 추가").click();
  const create=dialog(page,"동아리 추가");
  await create.getByLabel("동아리명").fill(name);
  await create.getByLabel("활동 분야").fill("음악");
  await create.getByLabel("한 줄 소개").fill("친구들과 함께 연주하는 모임");
  await create.getByLabel("동아리 소개").fill("악기를 처음 배우는 분도 함께할 수 있어요.");
  await create.getByLabel("모임 시간·장소").fill("토요일 오후 2시 · 연습실");
  await create.getByLabel("신규 가입 신청 받기").check();
  await button(create,"등록").click();
  await expect(page.getByRole("heading",{name,exact:true})).toBeVisible();
  await button(web,"동아리").click();
  await button(web,"내 동아리").click();
  await expect(web.getByText("아직 가입한 동아리가 없어요")).toBeVisible();
  await button(web,"모집 중").click();
  await web.getByRole("searchbox").fill(name);
  await web.getByRole("button",{name:new RegExp(name)}).click();
  await button(web,"가입 신청").click();
  const join=dialog(web,"동아리 가입 신청");
  await join.getByLabel("가입 동기",{exact:true}).fill("정기 합주에서 기타를 연주하고 싶습니다.");
  await join.getByRole("checkbox").check();
  await button(join,"신청하기").click();
  await expect(web.getByText("가입 심사 중",{exact:true})).toBeVisible();
  await expect(button(web,"가입 신청")).toHaveCount(0);
  await button(page.locator(".club-area"),"새로고침").click();
  await button(page,"가입 승인").click();
  await button(dialog(page,"가입을 승인할까요?"),"승인").click();
  const clubs=page.locator(".club-area");
  await expect(clubs).toContainText("동아리원 1명");
  const original=page.viewportSize();
  await page.setViewportSize({width:320,height:790});
  async function saveClub(part:string){
    const excel=button(clubs,"Excel");
    await expect(excel.locator(".excel-mark")).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const [file]=await Promise.all([page.waitForEvent("download"),excel.click()]);
    expect(file.suggestedFilename().normalize("NFC")).toContain("동아리-"+part);
    expect(await file.failure()).toBeNull();
  }
  await saveClub("가입심사");
  await button(clubs,"동아리원").click();
  await saveClub("동아리원");
  await button(clubs,"동아리 목록").click();
  await expect(clubs.locator(".club-choice").filter({hasText:name})).toBeVisible();
  await saveClub("목록");
  await clubs.locator(".club-choice").filter({hasText:name}).click();
  if(original)await page.setViewportSize(original);
  await button(page,"소식").click();
  await button(page,"소식 작성").click();
  const post=dialog(page,"소식 작성");
  await post.getByLabel("제목").fill("이번 주 연습 안내");
  await post.getByLabel("내용").fill("악보를 가져오세요.");
  await button(post,"게시").click();
  await expect(page.getByText("이번 주 연습 안내")).toBeVisible();
  await button(page,"활동 출석").click();
  await button(page,"활동 추가").click();
  const session=dialog(page,"활동 추가");
  await session.getByLabel("활동 이름").fill("첫 연습");
  await button(session,"출석부 만들기").click();
  await button(page,"출석 코드 열기").click();
  await button(page.getByRole("dialog"),"발급").click();
  const code=dialog(page,"동아리 출석 코드").locator("strong");
  await expect(code).toHaveText(/^\d{4}$/);
  const digits=await code.innerText();
  await page.keyboard.press("Escape");
  await button(web.locator(".club-area"),"새로고침").click();
  await expect(web.getByText("이번 주 연습 안내")).toBeVisible();
  await expect(web.getByText("가입 심사 중",{exact:true})).toHaveCount(0);
  await expect(button(web,"QR 생성")).toBeVisible();
  await expect(web.getByText("담당자 메뉴")).toHaveCount(0);
  await button(web,"출석 코드 입력").click();
  const check=dialog(web,"동아리 출석");
  await check.getByLabel("출석 코드").fill(digits);
  await button(check,"출석 확인").click();
  await expect(web.getByRole("status").filter({hasText:"첫 연습 · 출석"})).toBeVisible();
  await expect(button(web,"출석 코드 입력")).toHaveCount(0);
  for(const width of [390,320]){
    await web.setViewportSize({width,height:790});
    expect(await web.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await button(page,"출석부 새로고침").click();
  await expect(page.locator(".club-area")).toContainText("회원 입력");
  await page.setViewportSize({width:320,height:790});
  await saveClub("출석부-");
  await button(page,"활동 목록").click();
  await saveClub("월별출석-");
  await web.close();
});

test("회원 계정 찾기와 비밀번호 변경, 선택한 아이디만 저장",async({page,browser})=>{
  test.setTimeout(65000);
  const login="access"+Date.now();
  const active=await approvedMember(page,browser,login);
  const web=await browser.newPage({viewport:{width:390,height:844}});
  const address="/member?org="+process.env.FP_TEST_ORGANIZATION;
  await web.goto(address);
  const username=web.getByLabel("아이디",{exact:true});
  await expect(username).toHaveValue("");
  await button(page,"회원 웹 관리").click();
  await button(page,"승인된 회원").click();
  const row=dialog(page,"회원 웹 관리").getByRole("listitem").filter({hasText:login});

  async function issue(title:string){
    await button(row,"계정 찾기").click();
    const step=dialog(page,"회원 계정 찾기");
    await step.getByLabel(title,{exact:true}).check();
    await button(step,"코드 발급").click();
    await expect(step.getByRole("alert")).toBeVisible();
    await step.getByRole("checkbox").check();
    await button(step,"코드 발급").click();
    const issued=dialog(page,title+" 코드");
    const code=await issued.getByLabel("발급 정보").inputValue();
    await page.keyboard.press("Escape");
    await expect(issued).toHaveCount(0);
    return code;
  }

  const first=await issue("아이디 찾기");
  await button(web,"아이디 찾기").press("Enter");
  await web.getByLabel("일회용 코드").fill(first.toLowerCase().replaceAll("-",""));
  await button(web,"아이디 확인").click();
  await expect(web.getByRole("status")).toContainText(login);
  await button(web,"이 아이디로 로그인").click();
  await expect(username).toHaveValue(login);
  await expect(web.getByLabel("아이디 저장")).not.toBeChecked();
  const second=await issue("비밀번호 재설정");
  const next=crypto.randomUUID();
  await button(web,"비밀번호 재설정").click();
  await web.getByLabel("일회용 코드").fill(second);
  await web.getByLabel("새 비밀번호",{exact:true}).fill(next);
  const confirm=web.getByLabel("새 비밀번호 확인",{exact:true});
  await confirm.fill(crypto.randomUUID());
  await button(web,"비밀번호 변경").click();
  await expect(web.getByRole("main").getByRole("alert")).toContainText("서로 다릅니다");
  await expect(confirm).toBeFocused();
  await confirm.fill(next);
  await button(web,"비밀번호 변경").click();
  await expect(web.getByRole("status")).toContainText("비밀번호가 변경되었습니다");
  await active.reload();
  await expect(button(active,"로그인")).toBeVisible();
  await expect(active.getByText("홍길동님")).toHaveCount(0);
  await expect(username).toHaveValue(login);
  await web.getByLabel("비밀번호",{exact:true}).fill(next);
  await web.getByLabel("아이디 저장").check();
  await web.getByRole("checkbox",{name:"자동 로그인"}).uncheck();
  await button(web,"로그인").click();
  await expect(button(web,"로그아웃")).toBeVisible();
  expect((await web.context().cookies()).find(c=>c.name==="mvpass_member")?.expires).toBe(-1);
  await button(web,"로그아웃").click();
  await button(dialog(web,"로그아웃할까요?"),"로그아웃").click();
  await expect(username).toHaveValue(login);
  expect(await web.evaluate(()=>Object.values(localStorage).length)).toBe(1);
  await expect(web.getByLabel("비밀번호",{exact:true})).toHaveValue("");
  await web.getByLabel("아이디 저장").uncheck();
  await web.reload();
  await expect(username).toHaveValue("");
  await expect(web.getByLabel("아이디 저장")).not.toBeChecked();
  for(const width of [1440,768,390,320]){
    await web.setViewportSize({width,height:844});
    expect(await web.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await active.close();
  await web.close();
});

test("회원 비밀번호 직접 변경은 본인 확인 후 모든 탭을 로그아웃시키고 QR을 숨긴다",async({page,browser})=>{
  test.setTimeout(60000);
  const login="change"+Date.now(),current=crypto.randomUUID(),next=crypto.randomUUID();
  const context=await browser.newContext();
  const web=await approvedMember(page,context,login,current);
  await web.setViewportSize({width:320,height:568});
  const second=await context.newPage();
  await second.goto("/member?org="+process.env.FP_TEST_ORGANIZATION);
  await button(second,"QR 생성").click();
  const qr=dialog(second,"회원 QR");
  await expect(qr.getByRole("img")).toBeVisible();
  await web.bringToFront();
  const requests:string[][]=[];
  web.on("request",req=>{
    if(new URL(req.url()).pathname==="/v1/member/password"){
      requests.push([req.method(),...Object.keys(req.postDataJSON()).sort()]);
    }
  });
  const settings=web.getByRole("group",{name:"로그인 설정"});
  const open=button(settings,"비밀번호 변경");
  await open.press("Enter");
  const panel=dialog(web,"비밀번호 변경");
  const before=panel.getByLabel("현재 비밀번호",{exact:true});
  const password=panel.getByLabel("새 비밀번호",{exact:true});
  const confirm=panel.getByLabel("새 비밀번호 확인",{exact:true});
  const apply=button(panel,"변경 후 로그아웃");
  await before.fill(current);
  await button(panel,"현재 비밀번호 보기").click();
  await expect(before).toHaveAttribute("type","text");
  await web.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await open.click();
  await expect(before).toHaveValue("");
  await expect(before).toHaveAttribute("type","password");
  await before.fill(current);
  await password.fill(current);
  await confirm.fill(current);
  await apply.click();
  await expect(password).toBeFocused();
  await expect(panel.getByRole("alert")).toContainText("현재와 다른");
  await password.fill(next);
  await apply.click();
  await expect(confirm).toBeFocused();
  await expect(panel.getByRole("alert")).toContainText("서로 다릅니다");
  await expect(panel.getByRole("alert")).toBeInViewport({ratio:0.99});
  expect(requests).toEqual([]);
  await confirm.fill(next);
  await before.fill(crypto.randomUUID());
  await apply.click();
  await expect(panel.getByRole("alert")).toContainText("현재 비밀번호를 확인");
  await expect(before).toBeFocused();
  const alert=await panel.getByRole("alert").boundingBox();
  const footer=await panel.locator("footer").boundingBox();
  expect(alert&&footer&&alert.y+alert.height<=footer.y).toBe(true);
  await before.fill(current);
  await apply.click();
  await expect(web.getByRole("status")).toContainText("비밀번호를 변경했습니다");
  await expect(qr).toHaveCount(0);
  await expect(button(second,"로그인")).toBeVisible();
  expect(requests).toEqual([["PUT","current","password"],["PUT","current","password"]]);
  const state=await web.evaluate(()=>JSON.stringify([location.href,history.state,localStorage,sessionStorage]));
  expect([current,next].some(secret=>state.includes(secret))).toBe(false);
  await web.getByLabel("아이디",{exact:true}).fill(login);
  const pass=web.getByLabel("비밀번호",{exact:true});
  await expect(pass).toHaveValue("");
  await pass.fill(current);
  await button(web,"로그인").click();
  await expect(web.getByRole("alert").filter({hasText:"아이디와 비밀번호"})).toBeVisible();
  await pass.fill(next);
  await button(web,"로그인").click();
  await expect(web.getByText("홍길동님",{exact:true})).toBeVisible();
  await context.close();
});

test("모바일 부분 반납과 점검·분실 복구를 처리하고 반납 이력을 Excel로 저장한다",async({page})=>{
  const name="휴대용 빔프로젝터";
  await asset(page,"물품",name);
  await button(page,"물품 대여").click();
  await button(page,"물품 대여 등록").click();
  const form=dialog(page,"물품 대여 신청 등록");
  await button(form,"대여 물품").click();
  await page.getByRole("option",{name:new RegExp(name)}).click();
  await form.locator('[name="quantity"]').fill("4");
  await fill(form,"반납 테스트",false);
  await form.getByRole("checkbox").check();
  await button(form,"신청 접수").click();
  const row=page.getByRole("row").filter({hasText:"반납 테스트"});
  await button(row,"승인").click();
  await button(dialog(page,"신청 승인"),"신청 승인").click();
  await button(row,"대여 처리").click();
  await button(dialog(page,"대여 처리"),"대여 처리").click();
  await page.setViewportSize({width:360,height:780});
  async function fits(d:Locator){
    for(const width of [320,390,768,1280,360]){
      await page.setViewportSize({width,height:780});
      await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
      await expect.poll(()=>d.evaluate(root=>Math.max(...[root,...root.querySelectorAll(".fields,fieldset")].map(e=>e.scrollWidth-e.clientWidth)))).toBeLessThanOrEqual(1);
    }
  }
  const receive=dialog(page,"반납 처리");
  await button(row,"반납 처리").click();
  await button(receive,"수량·상태별 반납").click();
  await receive.getByLabel("정상 반납").fill("2");
  await receive.getByLabel("파손·점검").fill("1");
  await receive.getByLabel("분실").fill("2");
  await expect(receive.getByRole("status")).toContainText("1개 초과");
  await button(receive,"반납 처리").click();
  await expect(receive.getByRole("alert")).toContainText("수량");
  await receive.getByLabel("분실").fill("0");
  await expect(receive.getByRole("status")).toContainText("미반납 1개");
  await fits(receive);
  await button(receive,"반납 처리").click();
  await expect(row).toContainText("부분 반납");
  await expect(row).toContainText("미반납 1개");
  await button(row,"반납 처리").click();
  await expect(receive.locator(".return-all")).toContainText("1개");
  await button(receive,"수량·상태별 반납").click();
  await receive.getByLabel("분실").fill("1");
  await button(receive,"반납 처리").click();
  await expect(row).toContainText("점검·분실 2개");
  await button(page,"점검·분실만").click();
  await button(row,"수리·회수").click();
  const restore=dialog(page,"수리·회수 처리");
  await restore.getByLabel("수리 완료").fill("1");
  await restore.getByLabel("회수",{exact:true}).fill("1");
  await fits(restore);
  await button(restore,"수리·회수 처리").click();
  await expect(row).toHaveCount(0);
  await expect(page.getByText("현재 조건에 맞는 점검·분실 물품이 없습니다.")).toBeVisible();
  await button(page,"반납 이력").click();
  const history=dialog(page,"반납 이력");
  await expect(history.getByRole("listitem").filter({hasText:name})).toHaveCount(3);
  await expect(history).toContainText("수리 완료 1개 · 회수 1개");
  await fits(history);
  const [file]=await Promise.all([page.waitForEvent("download"),button(history,"Excel").click()]);
  expect(file.suggestedFilename().normalize("NFC")).toBe("MovePass-물품 반납 이력.xlsx");
  expect(await file.failure()).toBeNull();
});
