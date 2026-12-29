import type { FaceCamera } from "@/lib/faceApproval";
import {providers} from "@/lib/social";
import type {Operations} from "@/lib/servicePolicy";
import type { Entitlements, Feature, Plan } from "@/lib/features";

export const inquiryStatuses = { new: "신규", active: "상담 중", closed: "종료" };

export interface Option {
  key: Feature;
  name: string;
  group: string;
  minimum: Plan;
  requires: Feature[];
  any_of: Feature[];
  opt_in:boolean;
}
export interface Operator {
  expires_at:number;
  login: string;
  csrf: string;
  plans: Record<Plan,string>;
  options: Option[];
  operation_defaults:Operations;
  operation_presets:{youth:Operations};
}
export interface Customer extends Entitlements {
  id: string;
  name: string;
  slug: string;
  enabled: boolean;
  admin_hours: number;
  member_hours: number;
  qr_seconds: number;
  advance_days: number;
  updated_at: string;
  created_at: string;
}
export interface Details {
  organization: Customer;
}

export interface Change {
  workspace_title?:string;
  id:number;
  login:string;
  name:string|null;
  slug:string|null;
  org_id:string|null;
  action:string;
  created_at:string;
  snapshot:null | {target_id:string;staff_login:string} | {workspace:string;site_id:string|null;target_id:string|null;audit_id:string}
    | {device_id:string;site_id:string;device:string;site:string;app_version:string|null;
    camera?: FaceCamera | null; previous_expires:number|null;expires:number|null} | {publication:number;platforms:string[];kind:"app"|"display"} | (Entitlements & {name:string;enabled:boolean;extras?:Feature[];slug?:string;subject?:string;
    admin_hours?:number;member_hours?:number;qr_seconds?:number;advance_days?:number});
}
export const actions:Record<string,string> = {
  "excel.operators":"운영자 계정 Excel 저장",
  "operator.joined":"운영자 초대 수락",
  "operator.team_invite":"운영자 초대",
  "operator.team_recover":"운영자 복구 코드 발급",
  "operator.team_revoke":"운영자 코드 회수",
  "operator.team_enable":"운영자 이용 재개",
  "operator.team_disable":"운영자 이용 중지",
  "operator.team_logout":"운영자 접속 종료",
  "operator.team_promote":"운영 계정 관리 권한 부여",
  "operator.team_demote":"운영 계정 관리 권한 해제",
  "operator.team_review":"운영자 권한 검토",
  "excel.organizations":"기관 목록 Excel 저장","excel.administrators":"관리자 계정 Excel 저장",
  "excel.publications":"전체 발행 기록 Excel 저장","excel.trends":"기간별 통계 Excel 저장",
  "excel.approvals":"기기 승인 Excel 저장","excel.fleet":"업데이트 기기 Excel 저장","excel.features":"사용 기능 Excel 저장",
  "excel.inquiries":"도입 문의 Excel 저장","excel.changes":"변경 이력 Excel 저장",
  "workspace.opened":"기관 업무 열기", "workspace.action":"기관 업무 처리",
  ...Object.fromEntries(Object.entries(providers).flatMap(([key, {name}]) =>
    Object.entries({updated:"키 등록·교체",enabled:"사용 재개",disabled:"사용 중지",removed:"키 삭제"})
      .map(([action,label])=>["oauth."+key+"."+action,name+" 로그인 "+label]))),
  "face.approved":"얼굴인식 기기 승인","face.reapproved":"얼굴인식 기기 재승인",
  "face.extended":"기기 승인 연장","face.shortened":"기기 승인 기간 단축","face.stopped":"기기 승인 중지",
  "ios.registration":"iOS 서명본 등록 요청",
  "ota.published":"키오스크 업데이트 발행","ota.stopped":"키오스크 업데이트 중단",
  created:"기관 생성",updated:"설정 변경",resumed:"이용 재개",paused:"일시 중지",
  login:"운영자 로그인",logout:"운영자 로그아웃","operator.created":"운영자 등록","operator.password":"비밀번호 변경",
  "operator.logout_others":"다른 접속 종료",
  branding:"로고·강조색 변경",settings:"이용 정책 변경",revoked:"기관 전체 로그아웃",address:"기관 주소 변경",
  "admin.invite":"관리자 초대", "admin.joined":"초대 수락", "admin.recovery":"관리자 복구 코드 발급",
  "admin.role":"담당 사업장·역할 변경","admin.revoke_code":"발급 코드 회수","admin.recovered":"관리자 계정 복구",
  "operator.end_session":"운영자 접속 종료","operator.recovery_issued":"운영자 복구 코드 발급","operator.recovered":"운영자 계정 복구",
  "admin.enable":"관리자 이용 재개","admin.disable":"관리자 이용 중지","admin.logout":"관리자 로그아웃",
};
export type WorkspaceProps = {user:Operator; revision:number};
export const tabs = [
  ["dashboard", "운영 현황", "홈", "업무"],
  ["inquiries", "도입 문의", "문의", "업무"],
  ["users", "사용자 관리", "사용자", "업무"],
  ["approvals", "기기 승인", "기기 승인", "업무"],
  ["list", "기업·기관 관리", "기관", "기관 설정"],
  ["features", "등급·기능", "기능", "기관 설정"],
  ["access", "주소·이용 정책", "정책", "기관 설정"],
  ["staff", "기관 관리자", "관리자", "기관 설정"],
  ["ota", "키오스크 업데이트", "업데이트", "시스템"],
  ["oauth", "간편 로그인", "로그인", "시스템"],
  ["changes", "변경 이력", "이력", "시스템"],
  ["account", "내 계정", "계정", "시스템"],
] as const;
export type Tab = typeof tabs[number][0];

export const tiers: Plan[] = ["basic","standard","institution"];
export const rankAllows = (plan:Plan,option:Option) => tiers.indexOf(plan)>=tiers.indexOf(option.minimum);

export function extras(options:Option[],plan:Plan,keys:Feature[]) {
  return options.filter(o=>keys.includes(o.key)&&!rankAllows(plan,o)).map(o=>o.key);
}

export function preset(options:Option[], plan:Plan) {
  return options.filter(option=>!option.opt_in && rankAllows(plan,option)).map(o=>o.key);
}

// A plan change must not silently opt a customer into new modules.
export function includeFeatures(options:Option[],base:Feature[],requested:Feature[],previous:Feature[]=[]) {
  const selected=[...base];
  function add(key:Feature) {
    if(selected.includes(key))return;
    const option=options.find(o=>o.key===key);
    if(!option)return;
    option.requires.forEach(add);
    if(option.any_of.length&&!option.any_of.some(k=>selected.includes(k))) {
      const dependency=option.any_of.find(k=>previous.includes(k))??option.any_of[0];
      if(dependency)add(dependency);
    }
    selected.push(key);
  }
  requested.forEach(add);
  return options.filter(o=>selected.includes(o.key)).map(o=>o.key);
}

export function toggleOption(options:Option[], selected:Feature[], option:Option) {
  const next=new Set(selected);
  if (next.has(option.key)) {
    next.delete(option.key);
    // A prerequisite can itself be removed when its own prerequisite is cleared.
    let size;
    do {
      size=next.size;
      for (const o of options) {
        if (o.requires.some(key=>!next.has(key)) || (o.any_of.length && !o.any_of.some(key=>next.has(key)))) next.delete(o.key);
      }
    } while (next.size!==size);
  } else {
    const add=(o:Option)=>{
      if(next.has(o.key)) return;
      next.add(o.key);
      for (const required of o.requires) {
        const match=options.find(other=>other.key===required);
        if(match) add(match);
      }
    };
    add(option);
  }
  return options.filter(o=>next.has(o.key)).map(o=>o.key);
}

export function labels(options:Option[], keys:Feature[]) {
  return options.filter(o=>keys.includes(o.key)).map(o=>o.name).join(", ");
}

export function updated(date:string) {
  return new Intl.DateTimeFormat("ko-KR", {dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Seoul"}).format(new Date(date));
}
