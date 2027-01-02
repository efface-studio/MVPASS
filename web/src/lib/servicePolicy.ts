import type { Kind } from "./applications";

export const modules = [
  "member_profile", "kiosk_join", "facility_home", "program_calendar",
  "facility_visit", "facility_party", "facility_walkin", "facility_blocks",
  "facility_report", "facility_correct", "facility_csv"
] as const;
export type Module = typeof modules[number];
export type Hours = {start:number;end:number} | null;
export type Operations = {
  face_sharing:boolean;
  area:string;
  guardian_age:number;
  pending_days:number;
  number_lookup:boolean;
  birth_lookup:boolean;
  weekly:Hours[];
  interval:15|30|60;
  facility_intervals: (15|30|60)[];
  advance_days:number;
  same_day:boolean;
  notice:number;
  cutoff:number;
  cancel_notice:number;
  early_minutes:number;
  release_minutes:number;
  party_limit:number;
  walk_min:number;
  walk_max:number;
  walk_hours:number;
  free_current:number;
  age_limits:number[];
  facility_title:string;
  program_title:string;
  room_title:string;
  equipment_title:string;
  signup_title:string;
  report_format:"center"|"general";
};
export type ProfileRules=Pick<Operations,"area"|"guardian_age"|"pending_days">;
export type PortalOptions={modules?:Module[];operations?:Operations};
export function hasModule(info:PortalOptions,module:Module){
  return info.modules?.includes(module)??false;
}
export function usesDirectory(info:PortalOptions){
  return hasModule(info,"facility_home")||hasModule(info,"program_calendar")||hasModule(info,"facility_visit");
}
export type DirectoryTab="facilities"|"programs"|"room"|"item";
export function directoryTabs(site:PortalOptions & {kinds:Kind[]}){
  const {operations:rules,kinds}=site;
  const tabs:{key:DirectoryTab;title:string}[]=[];
  if(hasModule(site,"facility_home")&&(kinds.includes("room")||kinds.includes("item"))){
    tabs.push({key:"facilities",title:rules?.facility_title??"시설 이용"});
  }else{
    if(kinds.includes("room"))tabs.push({key:"room",title:rules?.room_title??"장소 대관"});
    if(kinds.includes("item"))tabs.push({key:"item",title:rules?.equipment_title??"물품 대여"});
  }
  if(kinds.includes("visitor"))tabs.push({key:"programs",title:rules?.program_title??"행사 신청"});
  return tabs;
}
