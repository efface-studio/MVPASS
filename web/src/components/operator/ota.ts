export const systems = ["ios", "android", "windows"] as const;
export type System = typeof systems[number];
export const systemNames = { ios:"iOS·iPadOS", android:"Android", windows:"Windows" };
export const languages = ["ko","en","zh","ja"] as const;
export type Language = typeof languages[number];
export const langNames = { ko:"한국어", en:"English", zh:"中文", ja:"日本語" };
export type Display = Record<Language,string> & {
  language: Language;
  background:"lobby"|"light"|"white";
  large:boolean;
};
export const defaults:Display = { ko:"", en:"", zh:"", ja:"", language:"ko", background:"lobby", large:false };
export const greetings = {
  ko:"{기관명}에\n방문하신 것을 환영합니다!", en:"Welcome to\n{기관명}!",
  zh:"欢迎来到\n{기관명}！", ja:"{기관명}へ\nようこそ！",
};
export type Kind="display"|"app";
export interface Package {
  build:number;
  version:string;
  sha256:string;
  size:number;
  valid_until:number|null;
}
export interface Device {
  id:string;
  name:string;
  system:System;
  platform:System|"ipados";
  online:boolean;
  last_seen:string|null;
  app_version:string|null;
  version:string|null;
  build:number|null;
  display_revision:number|null;
  app_revision:number|null;
  status:"idle"|"waiting"|"approval"|"downloading"|"installing"|"failed"|"installed"|"newer"|null;
  reported:string|null;
}
export interface Organization {
  id:string;
  slug:string;
  name:string;
  active:boolean;
  packages:Partial<Record<System,Package>>;
  devices:Device[];
}
export interface Publication {
  revision:number;
  title:string;
  kind:Kind;
  created_at:string;
  stopped_at:string|null;
  platforms:System[];
  organizations:number;
  display:Display|null;
}
type Current = Pick<Publication,"title"|"revision"|"stopped_at"> & { org_id:string; platform:System }
  & ({kind:"app";payload:Package}|{kind:"display";payload:Display});
export type Overview = {
  revision:number;
  current:Current[];
  organizations:Organization[];
  history:Publication[];
};

const statusLabels = {
  idle:"확인 중", waiting:"대기 중", approval:"설치 승인 필요", downloading:"받는 중",
  installing:"설치 중", failed:"설치 확인 필요", installed:"설치 완료", newer:"최신 버전 사용 중",
};

export function delivery(current:Current | undefined, org:Organization, device:Device) {
  if (!org.active) return "기관 이용 중지";
  if (!current || current.stopped_at) return "발행 없음";
  if (!device.reported) return "최초 설치 필요";
  if (current.kind==="display") return device.display_revision===current.revision?"적용 완료":"적용 대기";
  if (device.app_revision===current.revision && (device.status==="installed"||device.status==="newer")) return statusLabels[device.status];
  if (org.packages[device.system]?.sha256!==current.payload.sha256) return "파일 재발행 필요";
  if (!device.status || device.app_revision!==current.revision) return "기기 확인 대기";
  return statusLabels[device.status];
}

export function toggle<T>(items:T[],value:T) {
  return items.includes(value)?items.filter(item=>item!==value):[...items,value];
}
