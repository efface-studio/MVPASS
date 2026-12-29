import type { intakeSource } from "./applications";

export type Channel=keyof typeof intakeSource;
export type Audience="everyone"|"members"|"guests";
export interface Quota {
  scope?:"resource"|"kind"|"site";
  daily?:number;weekly?:number;monthly?:number;
  daily_minutes?:number;concurrent?:number;active_units?:number;
  no_overlap?:boolean;deny_overdue?:boolean;cooldown?:number;
}
export interface Cost {
  amount?:number;per_minutes?:number;per_unit?:boolean;deposit?:number;
  discount?:number;groups?:string[];
}
export interface Conditions {
  channels?:Channel[];
  audience?:Audience;
  groups?:string[];
  criteria?:{key:string;allowed:string[]}[];
  require_valid_until_end?:boolean;
  instructions?:string;agreement?:string;
  minimum?:number;maximum?:number;step?:number;reserve?:number;
  capacity_mode?:"strict"|"advisory";capacity_ceiling?:number;review_excess?:boolean;
  shared?:boolean;before?:number;after?:number;
  hold_pending?:boolean;review_minutes?:number;arrive_before?:number;arrive_after?:number;
  allow_cancel?:boolean;
  reopen_delay?:number;rebook_delay?:number;
  change_count?:number;change_notice?:number;change_time?:boolean;change_quantity?:boolean;review_changes?:boolean;
  self_start?:boolean;self_finish?:boolean;extension_count?:number;extension_minutes?:number;
  extension_window?:number;self_extend?:boolean;overdue_grace?:number;
  quota?:Quota;cost?:Cost;
}
export interface PublicConditions extends Omit<Conditions,"groups"|"criteria"|"hold_pending"|"review_minutes"|"cost"> {
  token:string|null;
  cost:Omit<Cost,"groups">;
  group_restricted:boolean;
}
export type Quote={base:number;amount:number;deposit:number};
export function won(n:number){return n.toLocaleString("ko-KR")+"원";}
export function estimate(rule:PublicConditions|undefined,count:number,minutes:number) {
  const cost=rule?.cost;
  const units=cost?.per_unit?count:1;
  const periods=cost?.per_minutes?Math.ceil(minutes/cost.per_minutes):1;
  return {base:(cost?.amount??0)*units*periods,deposit:(cost?.deposit??0)*units};
}
export const scopeNames={resource:"선택한 장소·물품별",kind:"사업장 내 같은 종류 전체",site:"사업장 내 대관과 대여 합산"};
export const quotaLabels={daily:"하루 신청 횟수",weekly:"주간 신청 횟수",monthly:"월간 신청 횟수",
  daily_minutes:"하루 이용 시간 (분)",concurrent:"진행 중인 신청 건수",active_units:"진행 중인 총 인원·수량"};

export function roomLimit(units:number,r?:Conditions){
  const advisory=r?.capacity_mode==="advisory";
  const available=(advisory?(r?.capacity_ceiling||100000):units)-(r?.reserve??0);
  const maximum=Math.min(available,r?.maximum||100000);
  const limited=!advisory||!!r?.capacity_ceiling||!!r?.maximum;
  return {advisory,maximum,limited};
}

export function validateConditions(r:Conditions,kind:"room"|"item",units?:number){
  if(kind==="room"&&r.rebook_delay){
    if(r.audience==="guests"||r.allow_cancel===false)throw Error("회원의 직접 취소를 허용할 때 재신청 대기를 설정할 수 있습니다.");
    if(r.rebook_delay<=(r.reopen_delay??0))throw Error("같은 회원의 재신청 대기는 전체 대기 시간보다 길게 설정하세요.");
  }
  if(kind==="room"&&r.capacity_mode==="advisory"){
    if(r.reserve&&!r.capacity_ceiling)throw Error("예비 자리를 두려면 수용 상한을 입력하세요.");
    if(r.capacity_ceiling){
      const cap=r.capacity_ceiling-(r.reserve??0);
      if(cap<(units??1))throw Error("예비 자리를 뺀 수용 상한이 권장 인원보다 작습니다.");
      if(cap<Math.max(r.minimum??1,r.maximum??0))throw Error("한 번에 신청할 인원을 실제 수용 범위 안에서 설정하세요.");
    }
  }
  if(r.channels&&!r.channels.length)throw Error("신청 경로를 하나 이상 선택하세요.");
  if(r.audience==="members"&&r.channels?.every(v=>v==="public"))throw Error("회원 확인을 할 수 있는 경로를 선택하세요.");
  if(r.audience==="guests"&&r.channels?.every(v=>v==="member"))throw Error("비회원 신청이 가능한 경로를 선택하세요.");
  if(kind==="room"&&r.maximum&&r.maximum<(r.minimum??1))throw Error("최대 인원은 최소 인원 이상으로 입력하세요.");
  if((r.arrive_before??0)>(r.before??0))throw Error("미리 이용할 수 있는 시간만큼 이용 전 준비 시간을 확보하세요.");
  if(r.change_count&&r.change_time===false&&r.change_quantity===false)throw Error("변경할 수 있는 항목을 하나 이상 선택하세요.");
  if(r.cost?.discount&&(!r.cost?.amount||!r.cost?.groups?.length))throw Error("감면율을 적용하려면 요금과 감면 대상 소속을 입력하세요.");
  if(r.cost?.per_minutes&&r.cost.per_minutes<5)throw Error("요금 단위를 0분 또는 5분 이상으로 설정하세요.");
  for(const groups of [r.groups,r.cost?.groups]){
    if(groups&&(groups.length>24||groups.some(group=>group.length>80)))throw Error("소속을 80자 이내로 최대 24개까지 입력하세요.");
  }
}
