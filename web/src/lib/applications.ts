import { readRoster, type Companion } from "./roomParty";
import type { PortalOptions } from "./servicePolicy";
import type { Branding } from "./branding";
import { readAnswers, type Answer, type EventItem, type FormDefinition } from "./forms";
import { koreanTime, localDate, textField } from "./api";

export const applicationKinds = {
  room: { title: "장소 대관", object: "대관 장소", units: "이용 인원", unit: "명", start: "사용 시작", active: "사용 중", finish: "사용 종료", done: "사용 완료" },
  visitor: { title: "행사 신청", object: "행사", units: "인원", unit: "명", start: "참석 확인", active: "참석 중", finish: "참석 완료", done: "참석 완료" },
  item: { title: "물품 대여", object: "대여 물품", units: "대여 수량", unit: "개", start: "대여 처리", active: "대여 중", finish: "반납 처리", done: "반납 완료" },
} as const;
export const kindOrder = ["room","visitor","item"] as const;
export type Kind = keyof typeof applicationKinds;
export type AssetKind = Exclude<Kind,"visitor">;
export type RequestState = "waiting"|"pending"|"approved"|"declined"|"canceled"|"in_use"|"completed"|"expired";
export type RequestAction = "approve"|"decline"|"cancel"|"start"|"finish"|"attend";
export const catalogPhotos = {
  "seminar-room":"세미나실", "meeting-room":"소회의실", "dance-studio":"댄스 연습실",
  "robot-workshop":"로봇 체험", "open-day":"오픈데이", "video-workshop":"영상 제작",
  "wireless-mic":"무선 마이크", "beam-projector":"빔프로젝터", "speaker":"스피커"
};
export type CatalogPhotoKey = keyof typeof catalogPhotos;
export const intakeSource = {public:"온라인 신청",admin:"관리자 접수",kiosk:"키오스크 접수",member:"회원 웹"};
export interface CenterSpace {
  category:string;
  max_hours:number;
  program?:string;
}
export interface Asset {
  center?:CenterSpace;
  conditions?:import("./conditions").PublicConditions;
  rental?:import("./rentals").RentalOffer;
  rental_closed?:boolean;
  booking?:import("./booking").Booking;
  photo: CatalogPhotoKey | null;
  id: string;
  name: string;
  units: number;
  kind: AssetKind;
}
export interface ManagedAsset extends Asset {
  site_id: string;
  site_name: string;
  enabled: boolean;
  in_use: number;
  damaged?:number;
  missing?:number;
  archived: boolean;
}
export interface Portal {
  paused?:boolean;
  listed: boolean;
  kiosk_enabled: boolean;
  enabled: boolean;
  key: string | null;
}
export interface Intake extends PortalOptions {
  kinds: Kind[];
  events: EventItem[];
  forms: Partial<Record<AssetKind,FormDefinition>>;
  resources: Asset[];
}
export function available(intake:Intake,kind:Kind) {
  return intake.kinds.includes(kind) && (kind==="visitor" ? intake.events.length>0 : intake.resources.some(x=>x.kind===kind));
}
export function firstKind(intake:Intake) {
  return intake.kinds.find(kind=>available(intake,kind))??intake.kinds[0]??"visitor";
}
export interface Catalog extends Intake {
  paused?:boolean;
  branding?:Branding;
  name: string;
  location: string;
  organization: string;
  consent: string;
  retention_days: number;
}
export type ReturnPart={remaining:number;normal:number;damaged:number;missing:number};
export interface Receipt {
  roster?:import("./roomParty").RosterPolicy;
  roster_until?:number;
  returns?:{main:ReturnPart;linked?:ReturnPart};
  decision?:string;
  promoted_at?:number;
  calendar_revision?:number;
  position?:number;
  version?:number;
  resource_id?:string|null;
  linked_id?:string|null;
  cancel_allowed?:boolean;
  change_until?:number|null;
  changes_left?:number;
  review_changes?:boolean;
  change_time?:boolean;
  change_quantity?:boolean;
  start_from?:number|null;
  deadline?:number|null;
  self_start?:boolean;
  self_finish?:boolean;
  instructions?:string;
  quote?:import("./conditions").Quote|null;
  extensions_left?:number;
  extension_minutes?:number;
  extension_window?:number;
  self_extend?:boolean;
  overdue_grace?:number;
  rental?:import("./rentals").Loan;
  pickup_until?:number|null;
  cancel_until?:number;
  id: string;
  kind: Kind;
  resource_name: string | null;
  event_id:string|null;
  event_name:string|null;
  event_location:string|null;
  starts: number;
  ends: number;
  quantity: number;
  state: RequestState;
  submitted_at: number;
  updated_at: number;
  started_at: number | null;
  finished_at: number | null;
}
export interface Application extends Receipt {
  notification?:"seen"|"checked"|"member"|"desk";
  site_id: string;
  site_name: string;
  resource_id: string | null;
  name: string | null;
  affiliation: string | null;
  source: keyof typeof intakeSource;
}
export interface ApplicationCounts {
  kind: Kind;
  pending: number;
  approved: number;
  active: number;
  overdue: number;
}
export interface Applicant {
  companions?:Companion[];
  answers?:Answer[];
  name: string;
  affiliation: string;
  phone?: string;
  host: string;
  purpose: string;
}
export const consentVersion = "site-requests-v1";

export function requestStatus(kind: Kind, state: RequestState) {
  const type = applicationKinds[kind];
  return {
    waiting: "순번 대기", pending: "승인 대기", approved: kind==="visitor"?"신청 완료":"승인", declined: "반려", canceled: "취소",
    in_use: type.active, completed: type.done, expired: "기한 만료",
  }[state];
}

export function applicationStatus(row:Receipt){
  if(row.returns){
    const {main,linked}=row.returns;
    const left=main.remaining+(linked?.remaining??0);
    if(row.state==="in_use"&&left<row.quantity+(row.rental?.linked_count??0))return "부분 반납";
    if(row.state==="completed"&&(main.damaged||main.missing||linked?.damaged||linked?.missing))return "대여 종료 · 점검 필요";
  }
  if(row.state==="waiting"&&row.position)return "대기 "+row.position+"번";
  if(row.rental&&row.state==="approved")return "수령 대기";
  if(row.rental&&row.state==="expired")return "미수령 만료";
  return requestStatus(row.kind,row.state);
}

export function requestTimes({starts,ends}: Pick<Receipt,"starts"|"ends">) {
  const a = localDate(starts);
  const b = localDate(ends);
  return a.replace("T"," ") + " – " + (a.slice(0,10) === b.slice(0,10) ? b.slice(11) : b.replace("T"," "));
}

export function newReceipt() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join("");
}

export function readSubmission(data: FormData, kind: Kind, nonce: string) {
  const event_id=kind==="visitor"?textField(data,"event_id"):null;
  if(kind==="visitor"&&!event_id)throw Error("참여할 행사를 선택하세요.");
  if(data.has("booking-day")&&!data.has("ends"))throw Error("예약 가능한 시작·종료 시간을 선택해 주세요.");
  if(data.has("unavailable"))throw Error(textField(data,"unavailable"));
  const rental=kind==="item"&&data.has("rental_revision")?{revision:Number(data.get("rental_revision")),linked_id:textField(data,"linked_id")||null}:undefined;
  const instant=rental&&!data.has("booking-day");
  const starts = instant?0:event_id?Number(data.get("starts")):koreanTime(textField(data,"starts"));
  const ends = instant?0:event_id?Number(data.get("ends")):koreanTime(textField(data,"ends"));
  const quantity = kind === "visitor" ? 1 : Number(textField(data,"quantity"));
  const resource_id = kind === "visitor" ? null : textField(data,"resource_id");
  const contact = {
    name: textField(data,"name"), phone: textField(data,"phone").replace(/[- ]/g,""),
  };
  if (kind !== "visitor" && !resource_id) throw Error(applicationKinds[kind].object + " 항목을 선택해 주세요.");
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw Error(applicationKinds[kind].units + " 항목을 확인해 주세요.");
  if (!instant&&(!(ends > starts) || ends - starts > 30 * 86400)) throw Error("종료 시각은 시작 이후 30일 이내로 선택해 주세요.");
  if (contact.phone && !/^0\d{8,10}$/.test(contact.phone)) throw Error("국내 연락처를 지역번호 또는 010부터 입력해 주세요.");
  if (!data.has("agree")) throw Error("개인정보 수집·이용 동의를 확인해 주세요.");
  const agreement=textField(data,"agreement")||undefined;
  const linked_agreement=textField(data,"linked_agreement")||undefined;
  return { kind, nonce, roster:kind==="room"?readRoster(data,quantity):undefined, wait:data.has("wait")||undefined, agreement, linked_agreement, resource_id, event_id, starts, ends, rental, quantity, contact, form:readAnswers(data), consent: consentVersion };
}
