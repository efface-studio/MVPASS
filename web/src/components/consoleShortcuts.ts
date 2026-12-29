import {
  Building2, CalendarPlus, ChartColumn, ClipboardList, Inbox, MapPinPlus, ScanFace,
  Settings2, Tablet, UserRoundCheck, UserRoundPlus,
} from "lucide-react";
import { query } from "@/lib/api";
import { applicationActions, applicationTabs } from "@/lib/applicationNavigation";
import { approvalStates } from "@/lib/faceApproval";
import { allowed, can, type Feature } from "@/lib/features";
import type { Context, Filter, Tab } from "@/lib/types";
import type { Match, SearchScope } from "./consoleResults";
import { inquiryStatuses, tiers, type Operator, type Tab as PlatformTab } from "./operator/options";

const adminTerms: Partial<Record<Tab,string>> = {
  dashboard:"대시보드 오늘 현황 일일 현황",
  visits:"출결 출근 체크인 출석부 입장 입실 방문 기록 출석 이력",
  bookings:"예약 내역 예약 조회 예약 확인",
  applications:"신청 내역 접수 관리 신청 승인",
  clubs:"클럽 동아리 모집 가입 게시글",
  people:"회원 관리 이용자 회원번호 사번 소속 사용자 권한 이용 권한",
  forms:"입력 항목 필수 문항 작성 양식 개인정보 수집",
  sites:"지점 센터 사업장 관리 사업장 주소 지점 관리",
  devices:"기기 단말 장치 키오스크 계정 키오스크 아이디 관리자 키 PIN",
  logs:"얼굴 인증 로그 인증 이력 성공 실패 얼굴 인식 기록",
  audit:"감사 로그 작업 이력 변경 이력",
  performance:"이용 실적 보고서 보고 자료",
};
const platformTerms: Partial<Record<PlatformTab,string>> = {
  dashboard:"서비스 운영 대시보드 오늘 현황",
  inquiries:"도입 상담 문의 내역 문의 관리 접수번호",
  approvals:"키오스크 승인 단말 승인 기기 등록 승인 무결성 승인 얼굴 인증 승인 무브페이스",
  users:"기관 사용자 기관별 사용자 관리 기관 회원 관리 회원 아이디 회원 계정 운영자 계정",
  list:"조직 회사 기관 목록 기관 검색 기관 업무 로고 강조색 브랜딩",
  features:"기능 설정 이용 등급 요금제 모듈 사용 기능",
  access:"기관 주소 도메인 서브도메인 로그인 유지 세션 설정 QR 유효 시간",
  staff:"조직 관리자 기관 관리자 계정 관리자 로그인 사업장 지점",
  ota:"OTA 앱 배포 업데이트 발행 버전",
  oauth:"OAuth 소셜 로그인 구글 Google 카카오 Kakao 네이버 Naver",
  changes:"작업 기록 감사 로그 변경 내역",
  account:"내 정보 마이페이지 비밀번호 변경 운영자 계정 로그인 기록 로그아웃",
};

export const featureTerms: Partial<Record<Feature,string>> = {
  face:"얼굴 인식 얼굴 인증 안면 인식 생체 인증",
  qr:"큐알 출석 QR 코드", manual:"수동 출석 직접 확인",
  member:"사용자 웹 회원 가입 회원 관리", kiosk:"단말 장치 기기",
  kiosk_login:"회원 로그인 아이디 출석",
  room:"장소 대관 공간 예약", item:"물품 대여 장비 대여",
  visitor:"행사 신청 프로그램 접수", clubs:"동아리 클럽",
  room_rules:"대관 규칙 예약 제한", item_rules:"대여 규칙 수령 설정",
  xlsx:"엑셀 Excel 다운로드", report_excel:"실적 보고서 엑셀 Excel 저장",
  report_pdf:"실적 보고서 PDF 저장", frontdesk:"현장 접수 방문 입장 퇴장",
  oauth_google:"구글 Google 소셜 로그인", oauth_naver:"네이버 Naver 소셜 로그인",
  oauth_kakao:"카카오 Kakao 소셜 로그인",
};

const initialSounds = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
export const compact = (s: string) => s.normalize("NFC").toLowerCase().replace(/[·ㆍ\s]/g,"");
function initials(text: string) {
  return text.replace(/[가-힣]/g, letter => initialSounds.charAt(Math.floor((letter.charCodeAt(0)-0xac00)/588)));
}

export function matches(term: string, ...fields: string[]) {
  const tokens = term.normalize("NFC").trim().toLowerCase().split(/[·ㆍ\s]+/).filter(Boolean);
  const text = fields.map(compact).join(" ");
  return tokens.length > 0 && tokens.every(word => text.includes(word) ||
    (/^[ㄱ-ㅎ]+$/.test(word) && initials(text).includes(word)));
}

export const jump = (hash: string) => () => { location.hash = hash; };

function adminActions(ctx: Context, term: string): Match[] {
  const {session,sites,site,go} = ctx;
  const active = sites.some(s=>s.enabled && (!site || s.id===site));
  const writer = session.role !== "auditor" && active;
  const owner = session.role === "owner" && active;
  const rows: Match[] = [];
  function add(key:string, title:string, hint:string, aliases:string, tab:Tab, filter:Filter, icon:Match["icon"]) {
    // The group label "신청 관리" is shared by unrelated actions. A query such
    // as "행사 관리" must select event management, not the application form.
    if (allowed(session,tab) && matches(term,title,aliases)) {
      rows.push({key:"action-"+key,title,hint,icon,visit:()=>go(tab,filter)});
    }
  }
  if (session.role==="owner") {
    if (!sites.length || can(session,"multi")) {
      add("site","사업장 등록","사업장","사업장 추가 지점 등록 지점 추가 센터 등록","sites",{sitePanel:"new"},MapPinPlus);
    }
    if (can(session,"face")) {
      add("model","모델 등록","사업장","얼굴 인식 모델 등록 얼굴 모델 추가","sites",{sitePanel:"approve"},ScanFace);
    }
  }
  if (owner) add("user","사용자 등록","사용자","회원 등록 신규 회원 사용자 추가","people",{add:true},UserRoundPlus);
  if (owner && can(session,"member")) {
    add("members","회원 웹 관리","사용자","회원가입 승인 가입 신청 계정 복구 회원 탈퇴","people",{peoplePanel:"members"},Settings2);
  }
  if (writer && can(session,"forms")) {
    add("signup","회원가입 항목 설정","사용자","회원가입 양식 가입 폼","people",{peoplePanel:"signup"},Settings2);
  }
  if (writer && can(session,"manual")) add("check","직접 출석 확인","출석·이용 기록","수동 출석 출석 처리","visits",{add:true},UserRoundCheck);
  if (writer) {
    add("booking","예약 등록","예약 관리","예약 추가 새 예약","bookings",{add:true},CalendarPlus);
    add("kiosk","키오스크 계정 만들기","키오스크","기기 추가 단말 등록 키오스크 등록 계정 생성","devices",{add:true},Tablet);
  }
  const labels = {
    room:"장소 대관 공간 예약 대여", visitor:"행사 신청 프로그램 신청 참가", item:"물품 대여 장비 대여 렌탈 반납",
    desk:"현장 접수 방문 입장 퇴장", facilities:"시설 이용 실적 통계", events:"행사 관리 프로그램 관리 일정",
    resources:"시설 관리",
  };
  const tabs = applicationTabs(session);
  for (const tab of tabs) {
    add(tab.id,tab.label,"신청 관리",labels[tab.id],"applications",{applicationTab:tab.id},ClipboardList);
    if (!writer) continue;
    for (const action of applicationActions(session,tab.id)) {
      if (action.id==="links" && tab!==tabs[0]) continue;
      const title = action.id==="form" ? tab.label+" 항목 설정" : action.label;
      const aliases = {links:"신청 링크 접수 주소 온라인 접수 현장 접수", booking:"장소 대관 규칙 예약 제한",
        rental:"물품 대여 규칙 대여 정책 수령 설정", form:labels[tab.id]+" 신청 양식 입력 항목"};
      add(tab.id+"-"+action.id,title,action.id==="links" ? "신청 관리" : tab.label,aliases[action.id],
        "applications",{applicationTab:tab.id,setup:action.id},Settings2);
    }
  }
  return rows;
}

function platformActions(user: Operator, term: string): Match[] {
  const rows: Match[] = [];
  if (matches(term,"새 기관 등록","기관 추가 조직 생성 기업 등록 신규 기관")) {
    rows.push({key:"new",title:"기관 등록",hint:"새 기업·기관",icon:Building2,visit:jump("new")});
  }
  if (matches(term,"운영자 계정 관리","운영자 초대 운영자 추가 운영자 권한 접속 종료 운영자 목록 권한 검토")) {
    rows.push({key:"team",title:"운영자 계정 관리",hint:"사용자 관리",icon:UserRoundCheck,visit:jump("users?view=team")});
  }
  if (matches(term,"기관 관리자 권한","직원 초대 관리자 초대 관리자 권한")) {
    rows.push({key:"user-staff",title:"기관 관리자 권한",hint:"사용자 관리",icon:UserRoundPlus,visit:jump("users?view=staff")});
  }
  for (const [status,label] of Object.entries(approvalStates)) {
    if (matches(term,label,"기기 "+label)) rows.push({key:"approval-"+status,title:"기기 "+label,
      hint:"기기 승인",icon:ScanFace,visit:jump("approvals"+query({status}))});
  }
  for (const [status,label] of Object.entries(inquiryStatuses)) {
    if (matches(term,label,label+" 문의","도입 문의 "+label)) rows.push({key:"inquiry-"+status,title:label+" 문의",
      hint:"도입 문의",icon:Inbox,visit:jump("inquiries"+query({status}))});
  }
  for (const plan of tiers) {
    if (matches(term,plan,user.plans[plan])) rows.push({key:"plan-"+plan,title:user.plans[plan],
      hint:"등급별 기관 목록",icon:Building2,visit:jump("list"+query({plan}))});
  }
  return rows;
}

function adminAliases(ctx: Context, tab: Tab) {
  const aliases = [adminTerms[tab]];
  const {session} = ctx;
  const add = (key:Feature) => { if (can(session,key)) aliases.push(featureTerms[key]); };
  if (tab==="visits") {
    add("qr");
    add("kiosk_login");
    if (session.role!=="auditor") add("xlsx");
  }
  if (tab==="logs") add("face");
  if (tab==="performance") {
    add("report_excel");
    add("report_pdf");
  }
  if (tab==="devices" && can(session,"face")) aliases.push("기기 승인 무결성 승인 얼굴 인식 승인");
  return aliases.filter(Boolean).join(" ");
}

export function shortcuts(scope: SearchScope, term: string) {
  const menu = scope.area === "admin"
    ? scope.items.map(m=>({...m, aliases:adminAliases(scope.ctx,m.id),visit:()=>scope.ctx.go(m.id)}))
    : scope.items.map(m=>({...m, aliases:platformTerms[m.id],visit:jump(m.id)}));
  const rows: Match[] = menu.filter(m=>!term || matches(term,m.label,m.short,m.group,m.id,m.aliases??"",
    scope.area==="platform" && m.group==="업무" ? "서비스 운영" : ""))
    .map(m=>({key:m.id,title:m.label,icon:m.icon,hint:m.group,visit:m.visit}));
  const trends = scope.area==="platform" || (scope.ctx.sites.length &&
    (allowed(scope.ctx.session,"visits") || allowed(scope.ctx.session,"applications")));
  if (term && trends && matches(term,"기간별 통계","요일별 시간대별 일별 추이 증감률",
    scope.area==="platform" ? "기관 등록과 도입 문의" : "이용 실적 사업장별 실적 비교")) {
    rows.push({key:"trends",title:"기간별 통계",hint:"운영 현황",icon:ChartColumn,
      visit:scope.area==="admin" ? ()=>scope.ctx.go("dashboard",{trends:true}) : jump("dashboard?view=trends")});
  }
  const actions = !term ? [] : scope.area==="admin" ? adminActions(scope.ctx,term) : platformActions(scope.user,term);
  return {rows,actions};
}
