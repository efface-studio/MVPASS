import { applicationKinds, kindOrder, type Kind } from "./applications";
import { can } from "./features";
import type { Session } from "./types";

export type ApplicationTab = Kind | "facilities" | "events" | "desk" | "resources";
export type ApplicationSetup = "links" | "form" | "booking" | "rental";

// The navigation and search dialog use the same contract, custom titles and actions.
export function applicationTabs(session: Session) {
  const center = can(session, "facility_visit");
  const calendar = can(session, "program_calendar");
  const rules = session.operations;
  const titles = {
    room: center && rules?.room_title || applicationKinds.room.title,
    visitor: calendar && rules?.program_title ? rules.program_title + " 신청" : applicationKinds.visitor.title,
    item: rules?.equipment_title || applicationKinds.item.title,
  };
  const tabs: {id:ApplicationTab; label:string}[] = kindOrder.filter(id=>can(session,id))
    .map(id=>({id, label:titles[id]}));
  if (can(session,"facility_report")) tabs.push({id:"facilities",label:"시설 실적"});
  if (can(session,"visitor")) tabs.push({id:"events",label:calendar && rules?.program_title ? rules.program_title+" 관리" : "행사 관리"});
  if (can(session,"frontdesk")) tabs.push({id:"desk",label:"현장 입퇴장"});
  if (can(session,"room","item")) tabs.push({id:"resources",label:center ? "시설 관리" :
    can(session,"room") && can(session,"item") ? "장소·물품 관리" : can(session,"room") ? "장소 관리" : "물품 관리"});
  return tabs;
}

export function applicationActions(session: Session, tab: ApplicationTab) {
  const actions: {id:ApplicationSetup; label:string}[] = [];
  if (session.role === "auditor") return actions;
  if (tab==="item" && can(session,"item_rules")) actions.push({id:"rental", label:"물품별 대여·수령 설정"});
  if (tab==="room" && can(session,"room_rules")) {
    if (!can(session,"facility_visit")) actions.push({id:"booking",label:"예약 시간·제한 설정"});
    else if (session.operations?.facility_intervals?.length) actions.push({id:"booking",label:"예약 단위 설정"});
  }
  if ((tab==="room" || tab==="item") && can(session,"forms")) actions.push({id:"form",label:"신청 항목 설정"});
  if (can(session,"online","onsite")) actions.push({id:"links",label:"접수 설정"});
  return actions;
}
