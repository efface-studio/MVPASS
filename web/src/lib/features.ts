import type { Provider } from "./social";
import type { Module, Operations } from "./servicePolicy";
import type { Kind } from "./applications";
import type { Session, Tab } from "./types";

export type Plan = "basic" | "standard" | "institution";
export type Feature = `oauth_${Provider}` | Kind | "people" | "member" | "kiosk" | "multi" | "manual" | "kiosk_login" | "qr" | "reservation" |
  "face" | "offline" | "room_rules" | "item_rules" | "online" | "onsite" | "frontdesk" | "clubs" | "forms" | "xlsx" | "report_pdf" | "report_excel" | "audit" | Module;

export interface Entitlements {
  plan: Plan;
  features: Feature[];
  revision: number;
  operations?: Operations;
}

export function can(session: Entitlements, ...keys: Feature[]) {
  return keys.some(key=>session.features.includes(key));
}

export function hasAttendance(session: Entitlements) {
  return can(session,"manual","face","kiosk_login","qr","facility_visit","kiosk_join");
}

export function allowed(session: Session, tab: Tab) {
  switch (tab) {
    case "dashboard":
    case "sites": return true;
    case "visits": return hasAttendance(session) || can(session, "reservation");
    case "bookings": return can(session,"reservation");
    case "applications": return can(session,"room","visitor","item");
    case "clubs": return session.role!=="auditor" && can(session,"clubs");
    case "forms": return session.role!=="auditor"&&can(session,"forms");
    case "people": return can(session,"people");
    case "devices": return can(session,"kiosk");
    case "logs": return can(session,"face");
    case "performance": return can(session,"report_pdf","report_excel");
    case "audit": return can(session,"audit");
    default: return false;
  }
}
