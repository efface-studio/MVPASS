import { test, expect, type Page } from "@playwright/test";
import type { Device, Person, Permission, Session } from "../src/lib/types";

const button = (page:Page,name:string) => page.getByRole("button",{name,exact:true});

test.beforeEach(async ({page})=>{
  const organization = process.env.FP_TEST_ORGANIZATION;
  const password = process.env.FP_TEST_PASSWORD;
  if(!organization?.startsWith("qa-") || !password) throw new Error("api에서 python -m tests.browser로 실행하세요.");
  await page.goto("/admin");
  await page.getByLabel("조직 코드").fill(organization);
  await page.getByLabel("계정",{exact:true}).fill("owner");
  await page.getByLabel("비밀번호").fill(password);
  await button(page,"로그인").click();
  await expect(page.getByRole("heading",{name:"운영 현황"})).toBeVisible();
  await expect(page.locator(".demo")).toHaveCount(0);
});

test("카메라 대기와 장애를 구별하고 오프라인과 호출은 알린다", async ({page}) => {
  await page.route(/\/v1\/admin\/devices(?:\?.*)?$/, async route => {
    const response = await route.fetch();
    const devices: Device[] = await response.json();
    const sample = devices.find(device => device.name === "연동 단말");
    if (!sample) throw new Error("연동 단말 누락");
    const idle: Device = { ...sample, name:"대기 단말", health:"standby", online:true,
      assistance:null, operator_locked:false, platform:"ios", local_sync:false };
    const items: Device[] = [
      idle,
      {...idle, id:"error", name:"고장 단말", health:"camera"},
      {...idle, id:"offline", name:"끊긴 단말", online:false},
      {...idle, id:"help", name:"호출 단말", assistance:{
        id:"call", requested_at:Date.now()/1000, language:"ko", accepted:false,
      }},
    ];
    await route.fulfill({response, json:items});
  });
  await button(page,"새로고침").click();
  await page.getByRole("link",{name:/^키오스크/}).click();
  const row = page.getByRole("row").filter({hasText:"대기 단말"});
  await expect(row).toContainText("카메라 대기");
  await row.getByRole("button",{name:/상세/}).click();
  await expect(page.getByRole("dialog",{name:"대기 단말"}).getByText("카메라 대기",{exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page,"단말 알림").click();
  const alerts = page.getByRole("dialog",{name:"단말 알림"});
  await expect(alerts).not.toContainText("대기 단말");
  await expect(alerts).toContainText("카메라 오류");
  await expect(alerts).toContainText("오프라인");
  await expect(alerts).toContainText("직원 호출");
});

test("서명된 단말 출석과 기기별 이력, 엑셀 및 명단 수정",async ({page})=>{
  await expect(page.getByRole("row").filter({hasText:"연동 검증"}).getByRole("cell",{name:/단말 얼굴인식$/})).toBeVisible();
  await expect(page.getByText("연동 검증",{exact:true})).toBeVisible();
  await page.getByRole("link",{name:/^키오스크/}).click();
  const row = page.getByRole("row").filter({hasText:"연동 단말"});
  await expect(row).toContainText("연결됨");
  await row.getByRole("button",{name:/상세/}).click();
  const dialog = page.getByRole("dialog",{name:"연동 단말"});
  await expect(dialog.getByText("기기에서 관리")).toBeVisible();
  await expect(dialog.getByText("672 MB",{exact:true})).toBeHidden();
  await dialog.getByText("기기 진단 및 기술 정보",{exact:true}).click();
  await expect(dialog.getByText("672 MB",{exact:true})).toBeVisible();
  await expect(dialog.getByText("무결성 승인",{exact:true})).toHaveCount(0);
  await dialog.getByRole("button",{name:"출석·이용 기록"}).click();
  await expect(page.getByText("단말 동기화",{exact:true})).toHaveCount(1);
  await expect(page.getByRole("row").filter({hasText:"단말 얼굴인식"})).toContainText("온라인");
  await expect(page.getByText("단말 직접 확인",{exact:true})).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"),button(page,"Excel").click()]);
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
  expect(await file.failure()).toBeNull();
  await page.getByRole("link",{name:"사용자",exact:true}).click();
  await expect(page.getByText("기기 내 등록")).toBeVisible();
  await button(page,"연동 검증 관리").click();
  await page.getByRole("button",{name:"정보 수정"}).click();
  const edit = page.getByRole("dialog",{name:"사용자 정보 수정"});
  await edit.getByLabel("소속",{exact:true}).fill("변경된 팀");
  await edit.getByRole("button",{name:"저장"}).click();
  await expect(page.getByText("변경된 팀",{exact:true})).toBeVisible();
  await page.getByRole("row").filter({hasText:"변경된 팀"}).getByRole("button",{name:"이력",exact:true}).click();
  await expect(page.getByText("변경된 팀",{exact:true})).toHaveCount(2);
  await button(page,"내 계정").click();
  await button(page,"로그아웃").click();
  await expect(page.getByRole("heading",{name:"관리자 로그인"})).toBeVisible();
});

test("관리자 명단에서 지정한 출석 단말용 일회용 코드 발급과 만료",async ({page})=>{
  await page.getByRole("link",{name:"사용자",exact:true}).click();
  await button(page,"연결 대상 관리").click();
  await page.getByRole("button",{name:"기기 연결",exact:true}).click();
  const form=page.getByRole("dialog",{name:"기존 사용자와 기기 연결"});
  await expect(form).toContainText("TEST-LINK");
  await form.getByRole("button",{name:"출석 단말"}).click();
  await page.getByRole("option",{name:/연동 단말/}).click();
  await button(page,"코드 발급").click();
  await expect(form.getByRole("alert")).toBeVisible();
  await form.getByRole("checkbox").check();
  await page.clock.install();
  await button(page,"코드 발급").click();
  const modal=page.getByRole("dialog",{name:"기기 연결 코드"});
  await expect(modal.getByLabel("일회용 코드")).toHaveText(/^\d{5} \d{5}$/);
  await expect(modal.getByRole("timer")).toBeVisible();
  await page.clock.fastForward(301000);
  await expect(modal.getByLabel("일회용 코드")).toHaveCount(0);
  await expect(modal).toContainText("유효 시간이 지났습니다");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
});

test("커스텀 날짜·시각·구분과 키보드 조작",async ({page})=>{
  await page.getByRole("link",{name:"출석·이용 기록"}).click();
  await expect(page.locator('select,input[type="date"],input[type="datetime-local"],input[type="time"]')).toHaveCount(0);
  await page.getByRole("button",{name:/^기록 날짜(?: · |$)/}).click();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(page.locator('input[name="day"]')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await button(page,"기록 구분").click();
  await page.getByRole("option",{name:"출석",exact:true}).click();
  await button(page,"조회").click();
  await expect(page.getByText("단말 직접 확인",{exact:true})).toBeVisible();
  await page.getByRole("link",{name:"예약 관리"}).click();
  await button(page,"예약 등록").click();
  await page.getByRole("button",{name:/^시작 일시(?: · |$)/}).click();
  await page.getByRole("textbox",{name:"시",exact:true}).fill("09");
  await page.getByRole("textbox",{name:"분",exact:true}).fill("30");
  await button(page,"적용").click();
  await expect(page.locator("input[name=starts]")).toHaveValue(/T09:30$/);
  await page.getByRole("button",{name:/^종료 일시(?: · |$)/}).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog",{name:"예약 등록"})).toBeVisible();
  await expect(page.getByRole("button",{name:/^종료 일시(?: · |$)/})).toBeFocused();
  await button(page,"취소").click();
});

test("좁은 화면에서 메뉴, 일정, 안내 영역의 가로 폭",async ({page})=>{
  await page.setViewportSize({width:375,height:812});
  await button(page,"메뉴 열기").click();
  await page.getByRole("link",{name:"인증 기록",exact:true}).click();
  await page.getByRole("button",{name:/^조회 종료일(?: · |$)/}).click();
  const popup=page.getByRole("dialog",{name:"조회 종료일"});
  await expect(popup).toBeVisible();
  expect(await popup.evaluate(el=> {
    const r=el.getBoundingClientRect();
    return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight;
  })).toBe(true);
  await page.keyboard.press("Escape");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test("관리자가 등록한 예약의 1회 이용 및 중복 이용 차단",async ({page})=>{
  await button(page,"예약 등록").click();
  const form=page.getByRole("dialog",{name:"예약 등록"});
  await form.getByRole("button",{name:"사용자 선택"}).click();
  await page.getByRole("option",{name:/연동 검증/}).click();
  await expect(form.getByRole("button",{name:"사용자 선택"})).toContainText("연동 검증");
  await form.getByLabel("서비스 이름").fill("입장권 검증");
  await form.getByRole("button",{name:"예약 등록"}).click();
  const row=page.getByRole("row").filter({hasText:"입장권 검증"});
  await expect(row).toContainText("이용 가능");
  await row.getByRole("button",{name:"이용 확인"}).click();
  const confirm=page.getByRole("dialog",{name:"예약 이용 확인"});
  await confirm.getByRole("button",{name:"이용 완료"}).click();
  await expect(confirm.getByRole("alert")).toBeVisible();
  await confirm.getByRole("checkbox").check();
  await confirm.getByRole("button",{name:"이용 완료"}).click();
  await expect(row).toContainText("이용 완료");
  await expect(row.getByRole("button")).toHaveCount(0);
});

test("상단 검색, 새 등록 창 재열기와 기기 알림, 메뉴 전환", async ({page}) => {
  await page.keyboard.press("/");
  const search = page.getByLabel("통합 검색어");
  await expect(search).toBeFocused();
  await search.fill("TEST-LINK");
  await search.press("Enter");
  const details = page.getByRole("dialog",{name:"연결 대상",exact:true});
  await expect(details).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(page.getByLabel("사용자 검색", {exact:true})).toHaveValue("TEST-LINK");
  await expect(page.getByRole("table").getByText("연결 대상")).toBeVisible();
  await expect(page.getByRole("table").getByText("연동 검증")).toHaveCount(0);
  for (const [option, name] of [["사용자 등록","사용자 등록"],["사용자 등록","사용자 등록"],
    ["키오스크 등록","키오스크 계정 만들기"],["예약 등록","예약 등록"]] as const) {
    await button(page,"빠른 등록").click();
    await page.getByRole("dialog",{name:"빠른 등록"}).getByRole("button",{name:option,exact:true}).click();
    await expect(page.getByRole("dialog",{name,exact:true})).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await button(page,"단말 알림").click();
  await expect(page.getByRole("dialog",{name:"단말 알림"})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page,"단말 알림")).toBeFocused();
  await button(page,"전체 메뉴").click();
  await page.getByRole("dialog",{name:"전체 관리 메뉴"}).getByRole("link",{name:"사업장"}).click();
  await expect(page.getByRole("heading",{name:"사업장",exact:true})).toBeVisible();
  await page.setViewportSize({width:360,height:740});
  await button(page,"통합 검색 열기").click();
  await search.fill("연동 검증");
  await search.press("Enter");
  await expect(page.getByRole("dialog",{name:"연동 검증",exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("table").getByText("연동 검증")).toBeVisible();
  await expect(page.getByRole("table").getByText("연결 대상")).toHaveCount(0);
});

test("기관 최고 관리자는 로고와 강조색을 바꿀 수 없다",async({page})=>{
  await expect(page.getByRole("link",{name:"로고·강조색"})).toHaveCount(0);
  await page.goto("/admin#branding");
  await expect(page.getByRole("heading",{name:"운영 현황"})).toBeVisible();
  await expect(page.locator(".brand-editor")).toHaveCount(0);
  await expect(page.getByLabel("강조색 코드")).toHaveCount(0);
  await expect(page.getByLabel("로고 파일")).toHaveCount(0);
});

test("한글 주소에서도 키오스크 아이디는 영문 기관 코드를 사용한다",async({page})=>{
  const name = "중구청소년센터";
  const slug = new URL("https://" + name + ".example").hostname.split(".")[0];
  await page.route("**/v1/admin/me",async route=>{
    const response = await route.fetch();
    const session: Session = await response.json();
    await route.fulfill({response,json:{...session,slug,kiosk_code:"sjyc"}});
  });
  await page.route("**/v1/admin/devices/accounts",async route=>{
    const body = route.request().postDataJSON();
    expect(body.account.login).toBe("desk-01");
    await route.fulfill({status:201,json:{device_id:crypto.randomUUID(),kiosk_login:"sjyc.desk-01"}});
  });
  await page.reload();
  await page.getByRole("link",{name:/^키오스크/}).click();
  await button(page,"계정 만들기").click();
  const create = page.getByRole("dialog",{name:"키오스크 계정 만들기"});
  await expect(create).toContainText("sjyc.");
  await expect(create).not.toContainText("xn--");
  await create.getByLabel("단말 이름").fill("안내 데스크");
  await create.getByLabel("키오스크 아이디").fill("Desk-01");
  for(const width of [320,390,768,1360]){
    await page.setViewportSize({width,height:820});
    await expect.poll(()=>create.locator(".kiosk-login-id").evaluate(element=>{
      const input=element.querySelector("input");
      return element.scrollWidth<=element.clientWidth+1 && !!input && input.clientWidth>=60;
    })).toBe(true);
  }
  const password = crypto.randomUUID();
  await create.getByLabel("비밀번호",{exact:true}).fill(password);
  await create.getByLabel("비밀번호 확인").fill(password);
  await create.getByRole("button",{name:"계정 만들기"}).click();
  const saved = page.getByRole("dialog",{name:"키오스크 계정 저장 완료"});
  await expect(saved.getByLabel("키오스크 아이디")).toHaveValue("sjyc.desk-01");
  await expect(saved.getByRole("button",{name:/이전 앱용 아이디 복사/})).toHaveCount(0);
  await expect(saved).not.toContainText("xn--");
});

test("관리자는 키오스크별 아이디를 만들고 비밀번호를 재설정할 수 있다", async ({page})=>{
  await page.getByRole("link",{name:/^키오스크/}).click();
  await button(page,"계정 만들기").click();
  const create = page.getByRole("dialog",{name:"키오스크 계정 만들기"});
  await create.getByLabel("단말 이름").fill("안내데스크");
  await create.getByLabel("키오스크 아이디").fill("Lobby-01");
  await expect(create).toContainText(process.env.FP_TEST_ORGANIZATION+".");
  const password = crypto.randomUUID();
  await create.getByLabel("비밀번호",{exact:true}).fill(password);
  await create.getByLabel("비밀번호 확인").fill(crypto.randomUUID());
  await create.getByRole("button",{name:"계정 만들기"}).click();
  await expect(create.getByRole("alert")).toContainText("비밀번호가 일치하지 않습니다");
  await create.getByLabel("비밀번호 확인").fill(password);
  await create.getByRole("button",{name:"계정 만들기"}).click();
  const saved = page.getByRole("dialog",{name:"키오스크 계정 저장 완료"});
  const login = process.env.FP_TEST_ORGANIZATION+".lobby-01";
  await expect(saved.getByLabel("키오스크 아이디")).toHaveValue(login);
  await expect(saved.locator("input[type=password]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  const row = page.getByRole("row").filter({hasText:login});
  await expect(row).toContainText("연결 대기");
  await row.getByRole("button",{name:/상세/}).click();
  const detail = page.getByRole("dialog",{name:"안내데스크"});
  await expect(detail).toContainText(login);
  await expect(detail.getByRole("button",{name:"연결 정보 재발급"})).toHaveCount(0);
  await detail.getByRole("button",{name:"비밀번호 재설정"}).click();
  const reset = page.getByRole("dialog",{name:"키오스크 계정 설정"});
  const changed = crypto.randomUUID();
  await reset.getByLabel("새 비밀번호").fill(changed);
  await reset.getByLabel("비밀번호 확인").fill(changed);
  await reset.getByRole("button",{name:"키오스크 계정 설정"}).click();
  await expect(saved.getByLabel("키오스크 아이디")).toHaveValue(login);
});

test("Windows 단말은 출석 전용으로 연결 정보를 발급하고 생체인식 메뉴를 숨긴다",async ({page})=>{
  await page.getByRole("link",{name:/^키오스크/}).click();
  await button(page,"계정 만들기").click();
  await button(page,"이전 앱용 연결 정보로 등록").click();
  const form=page.getByRole("dialog",{name:"단말 등록"});
  await form.getByLabel("단말 이름").fill("윈도우 접수대");
  await form.getByRole("button",{name:"운영체제"}).click();
  await page.getByRole("option",{name:"Windows",exact:true}).click();
  await expect(form).toContainText("온라인 QR 출석");
  await form.getByRole("button",{name:"용도"}).click();
  await expect(page.getByRole("option")).toHaveText(["출석 체크"]);
  await page.getByRole("option",{name:"출석 체크"}).click();
  await button(page,"연결 정보 발급").click();
  await expect(page.getByRole("dialog",{name:"일회용 단말 연결 정보"})).toBeVisible();
  await page.keyboard.press("Escape");
  const row=page.getByRole("row").filter({hasText:"윈도우 접수대"});
  await expect(row).toContainText("Windows");
  await row.getByRole("button",{name:/상세/}).click();
  const detail=page.getByRole("dialog",{name:"윈도우 접수대"});
  await expect(detail).toContainText("출석 체크");
  await expect(detail).not.toContainText("무결성 승인");
  await expect(detail.getByRole("button",{name:"인증 기록"})).toHaveCount(0);
});

test("키오스크 앱 설치 링크를 발급하고 QR을 다시 본 뒤 회수",async({page,browser})=>{
  await page.getByRole("link",{name:/^키오스크/}).click();
  await button(page,"앱 다운로드").click();
  const dialog=page.getByRole("dialog");
  await expect(dialog.getByText(/MVPASS.apk/)).toBeVisible();
  await expect(dialog.getByText(/Keystore/)).toBeVisible();
  await button(page,"iOS·iPadOS").click();
  await expect(dialog.getByText(/Ad Hoc/)).toBeVisible();
  await expect(button(page,"설치 링크 발급")).toHaveCount(0);
  await button(page,"Windows").click();
  await expect(dialog.getByText(/게시자 서명/)).toBeVisible();
  await button(page,"Android").click();
  await button(page,"설치 링크 발급").click();
  await expect(dialog.getByRole("img",{name:"앱 설치 링크 QR"})).toBeVisible();
  const url=await dialog.getByLabel("앱 설치 링크",{exact:true}).inputValue();
  await button(page,"링크 관리").click();
  await button(page,"링크·QR").click();
  expect(await dialog.getByLabel("앱 설치 링크",{exact:true}).inputValue()===url).toBe(true);
  await dialog.getByText("닫기",{exact:true}).click();
  // The kiosk browser has no admin session, organization cookie or saved membership.
  const target=await browser.newPage({viewport:{width:360,height:780},locale:"ko-KR"});
  await target.goto(url);
  await expect(target.getByRole("heading",{name:"MVPASS 키오스크 설치"})).toBeVisible();
  expect(new URL(target.url()).hash).toBe("");
  expect(await target.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  const download=target.waitForEvent("download");
  await target.getByRole("link",{name:"Android용 파일 다운로드"}).click();
  const apk=await download;
  expect(apk.suggestedFilename()).toBe("MVPASS.apk");
  expect(await apk.failure()).toBeNull();
  await page.bringToFront();
  await page.reload();
  await button(page,"앱 다운로드").click();
  await expect(dialog.getByText(/다운로드 요청 1회/)).toBeVisible();
  await button(page,"회수").click();
  await button(page,"회수하기").click();
  await expect(dialog.getByRole("status")).toContainText("회수했습니다");
  await target.bringToFront();
  await target.reload();
  await expect(target.getByRole("heading",{name:"설치 링크를 열 수 없습니다"})).toBeVisible();
  await target.close();
  await page.setViewportSize({width:360,height:780});
  await button(page,"Windows").click();
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy();
});

test("키오스크에서 요청한 언어로 직원 호출을 확인하고 닫는다", async ({page}) => {
  const calls = page.getByRole("region",{name:"키오스크 직원 호출"});
  await expect(calls.getByText(/일본어 안내 요청/)).toBeVisible();
  const badge = page.locator(".rail a[href='#devices'] .menu-count");
  await expect(badge).toHaveText("1");
  await calls.getByRole("button",{name:"호출 확인"}).click();
  await expect(calls.getByText(/응대 중/)).toBeVisible();
  await calls.getByRole("button",{name:"응대 완료"}).click();
  await expect(calls).toHaveCount(0);
  await expect(badge).toHaveCount(0);
  await page.getByRole("link",{name:/^키오스크/}).click();
  await button(page,"호출 내역").click();
  const history=page.getByRole("dialog",{name:"직원 호출 내역"});
  await history.getByRole("button",{name:"응대 상태"}).click();
  await page.getByRole("option",{name:"응대 완료"}).click();
  await expect(history.getByText(/일본어 안내 요청/)).toBeVisible();
  await expect(history.getByText(/담당 owner/)).toBeVisible();
});

test("지난 출석 안내와 기록 취소·복원 이력",async ({page})=>{
  await button(page,"직접 출석 확인").click();
  await page.getByLabel("지난 출석 입력").check();
  await expect(page.getByLabel("처리 사유")).toBeVisible();
  await page.keyboard.press("Escape");
  const record=page.getByRole("row").filter({hasText:"단말 직접 확인"});
  await record.getByRole("button",{name:"기록 상세"}).click();
  const review=page.getByRole("dialog",{name:"출석·이용 기록 상세"});
  await review.getByLabel("처리 사유").fill("대상 확인 필요");
  await review.getByRole("button",{name:"기록 취소"}).click();
  await expect(review).toHaveCount(0);
  await expect(record).toHaveCount(0);
  await button(page,"집계 상태").click();
  await page.getByRole("option",{name:"취소 기록"}).click();
  await button(page,"조회").click();
  await record.getByRole("button",{name:"기록 상세"}).click();
  await expect(review.getByText("대상 확인 필요")).toBeVisible();
  await review.getByLabel("처리 사유").fill("현장 재확인");
  await review.getByRole("button",{name:"기록 복원"}).click();
  await expect(review).toHaveCount(0);
  await expect(record).toHaveCount(0);
});

test("기기 상태와 얼굴 승인을 구분하고 목록 조건을 유지한 채 상세 작업을 취소한다", async ({ page }) => {
  let writes = 0;
  await page.route(/\/v1\/admin\/devices(?:\/.*|\?.*)?$/, async route => {
    if (route.request().method() !== "GET") {
      writes++;
      return route.abort();
    }
    const response = await route.fetch();
    const [sample]: Device[] = await response.json();
    if (!sample) throw new Error("테스트 단말 누락");
    const device: Device = {
      ...sample, name: "안내 데스크", kiosk_login: "test.desk", platform: "ios", local_sync: false,
      app_version: "0.5.8", state: "paired", health: "ok", online: true, trusted_until: null,
      operator_expires: null, operator_locked: false, assistance: null, public_key_hash: "a".repeat(64),
      face_approval: { moveface: false, status: "pending", reason: null, expires: null },
    };
    return route.fulfill({response, json: [
      device,
      {...device, id: "other", kiosk_login: "test.other", name: "로비",
        face_approval: { moveface: false, status: "active", reason: null, expires: 2100000000 }},
      {...device, id: "tablet", kiosk_login: "test.tablet", name: "태블릿", platform: "android", app_version: "0.6.5",
        face_approval: { moveface: false, status: "pending", camera: "rgb_challenge_v1", reason: null, expires: null }},
    ]});
  });
  await button(page,"새로고침").click();
  await button(page,"사이드바 접기").click();
  await page.getByRole("link",{name:"키오스크",exact:true}).click();
  await button(page,"사이드바 펼치기").click();
  const tablet = page.getByRole("row").filter({hasText:"test.tablet"});
  await expect(tablet).toContainText("Android");
  await expect(tablet).toContainText("동작 확인 시험");
  await tablet.getByRole("button",{name:/상세 보기/}).click();
  const info = page.getByRole("dialog",{name:"태블릿"});
  await expect(info).toContainText("일반 카메라 · 동작 확인 시험");
  await expect(info).toContainText("운영자의 재승인");
  await expect(info.getByRole("button",{name:"승인",exact:true})).toHaveCount(0);
  await page.keyboard.press("Escape");
  const row = page.getByRole("row").filter({hasText: "test.desk"});
  await expect(row).toContainText("연결됨");
  await expect(row).toContainText("승인 대기");
  const search = page.getByLabel("키오스크 검색");
  await search.fill("TEST.");
  await button(page,"기기 상태 필터").click();
  await page.getByRole("option",{name:"얼굴 승인 필요"}).click();
  await expect(page.getByText("test.other")).toHaveCount(0);
  const open = row.getByRole("button",{name:/상세 보기/});
  await open.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog",{name:"안내 데스크"});
  await expect(panel).toContainText("서비스 운영자");
  await expect(panel.getByRole("button",{name:"원격 데이터 폐기"})).toHaveCount(0);
  await expect(panel.getByRole("button",{name:"승인",exact:true})).toHaveCount(0);
  await expect(panel.getByText("공개 키 지문",{exact:true})).toBeHidden();
  await panel.getByRole("button",{name:"관리자 키 발급"}).click();
  await expect(page.getByRole("dialog",{name:"관리자 키 발급"})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("button",{name:"관리자 키 발급"})).toBeFocused();
  await panel.getByText("사용 중지 및 폐기",{exact:true}).click();
  await panel.getByRole("button",{name:"원격 데이터 폐기"}).click();
  await page.getByRole("dialog",{name:"원격 데이터 폐기"}).getByRole("button",{name:"취소"}).click();
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({width,height:690});
    expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(search).toHaveValue("TEST.");
  await search.fill("일치하지 않는 이름");
  await expect(page.getByText(/조건에 맞는 키오스크/)).toBeVisible();
  await button(page,"검색어 지우기").click();
  await expect(search).toBeFocused();
  await button(page,"기기 상태 필터").click();
  await page.getByRole("option",{name:"전체 상태"}).click();
  await button(page,"로비 상세 보기").click();
  await expect(page.getByRole("dialog",{name:"로비"})).toContainText("회원 얼굴 등록");
  expect(writes).toBe(0);
});

test("얼굴 등록은 사업장 수로 표시하지 않고 사용자 관리에서 동기화 범위를 안내한다", async ({page})=>{
  const site: Permission = {
    site_id:"branch-a", site_name:"본점", starts:1700000000, ends:1900000000, service_only:true,
    enabled:true, enrolled:true, local_enrolled:false, basis:"consent",
  };
  const user: Person = { id:"person-a", employee_no:"USER001", name:"등록 회원", affiliation:"운영팀",
    enabled:true, permissions:[site,{...site,site_id:"branch-b",site_name:"지점"}] };
  const items = [user, {...user, id:"person-b", employee_no:"USER002", name:"신규 회원",
    permissions:[{...site,enrolled:false}]}];
  await page.route(/\/v1\/admin\/people\?.*$/, route=>route.fulfill({json:{items,total:items.length}}));
  await page.getByRole("link",{name:"사용자",exact:true}).click();
  const row=page.getByRole("row").filter({hasText:"USER001"});
  await expect(row.getByText("등록됨",{exact:true})).toBeVisible();
  await expect(row).not.toContainText(/등록\s*\d+곳/);
  await expect(page.getByRole("row").filter({hasText:"USER002"})).toContainText("미등록");
  await button(page,"등록 회원 관리").click();
  const details=page.getByRole("dialog",{name:"등록 회원"});
  await expect(details).toContainText("같은 사업장");
  await expect(details).toContainText("동기화");
  await expect(button(page,"사용자 삭제")).toBeHidden();
  await button(page,"권한 설정").click();
  await expect(page.getByRole("dialog",{name:"사업장 이용 권한"})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page,"권한 설정")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page,"등록 회원 관리")).toBeFocused();
});
