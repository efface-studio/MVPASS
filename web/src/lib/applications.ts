import { koreanTime, localDate, textField } from "./api";

export const applicationKinds = {
  room: { title: "장소 대관", object: "대관 장소", units: "이용 인원", unit: "명", start: "사용 시작", active: "사용 중", finish: "사용 종료", done: "사용 완료" },
  visitor: { title: "외부 방문", object: "방문", units: "인원", unit: "명", start: "입실 처리", active: "방문 중", finish: "퇴실 처리", done: "퇴실 완료" },
  item: { title: "물품 대여", object: "대여 물품", units: "대여 수량", unit: "개", start: "대여 처리", active: "대여 중", finish: "반납 처리", done: "반납 완료" },
} as const;
export const kindOrder = ["room","visitor","item"] as const;
export type Kind = keyof typeof applicationKinds;
export type AssetKind = Exclude<Kind,"visitor">;
export type RequestState = "pending"|"approved"|"declined"|"canceled"|"in_use"|"completed"|"expired";
export type RequestAction = "approve"|"decline"|"cancel"|"start"|"finish";
export const catalogPhotos = { "seminar-room":"세미나실", "robot-workshop":"로봇 체험", "wireless-mic":"무선 마이크" };
export type CatalogPhotoKey = keyof typeof catalogPhotos;
export const intakeSource = {public:"온라인 신청",admin:"관리자 접수",kiosk:"키오스크 접수"};
export interface Asset {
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
  archived: boolean;
}
export interface Portal {
  kiosk_enabled: boolean;
  enabled: boolean;
  key: string | null;
}
export interface Catalog {
  name: string;
  location: string;
  organization: string;
  consent: string;
  retention_days: number;
  resources: Asset[];
}
export interface Receipt {
  id: string;
  kind: Kind;
  resource_name: string | null;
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
  name: string;
  affiliation: string;
  phone: string;
  host: string;
  purpose: string;
}
export const consentVersion = "site-requests-v1";

export function requestStatus(kind: Kind, state: RequestState) {
  const type = applicationKinds[kind];
  return {
    pending: "승인 대기", approved: "승인", declined: "반려", canceled: "취소",
    in_use: type.active, completed: type.done, expired: "기한 만료",
  }[state];
}

export function requestTimes({starts,ends}: Receipt) {
  const a = localDate(starts);
  const b = localDate(ends);
  return a.replace("T"," ") + " – " + (a.slice(0,10) === b.slice(0,10) ? b.slice(11) : b.replace("T"," "));
}

export function newReceipt() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join("");
}

export function readSubmission(data: FormData, kind: Kind, nonce: string) {
  const starts = koreanTime(textField(data,"starts"));
  const ends = koreanTime(textField(data,"ends"));
  const quantity = kind === "visitor" ? 1 : Number(textField(data,"quantity"));
  const resource_id = kind === "visitor" ? null : textField(data,"resource_id");
  const contact: Applicant = {
    name: textField(data,"name"), phone: textField(data,"phone").replace(/[- ]/g,""),
    affiliation: textField(data,"affiliation"), host: textField(data,"host"), purpose: textField(data,"purpose"),
  };
  if (kind !== "visitor" && !resource_id) throw Error(applicationKinds[kind].object + " 항목을 선택해 주세요.");
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw Error(applicationKinds[kind].units + " 항목을 확인해 주세요.");
  if (!(ends > starts) || ends - starts > 30 * 86400) throw Error("종료 시각은 시작 이후 30일 이내로 선택해 주세요.");
  if (!contact.name || (kind === "visitor" && (!contact.host || !contact.purpose))) throw Error("신청자와 방문 정보를 확인해 주세요.");
  if (!/^0\d{8,10}$/.test(contact.phone)) throw Error("국내 연락처를 지역번호 또는 010부터 입력해 주세요.");
  if (!data.has("agree")) throw Error("개인정보 수집·이용 동의를 확인해 주세요.");
  return { kind, nonce, resource_id, starts, ends, quantity, contact, consent: consentVersion };
}
