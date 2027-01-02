import {
  Box, Building2, CalendarCheck, CalendarDays, ClipboardList, DoorOpen, Files, MapPin, Search,
  Settings2, Tablet, UserRound, UsersRound, type LucideIcon,
} from "lucide-react";
import { query, stamp } from "@/lib/api";
import { applicationKinds, requestStatus, type RequestState } from "@/lib/applications";
import { deviceStatus } from "@/lib/deviceStatus";
import { can } from "@/lib/features";
import { kioskLabel, tenantDomain, tenantLabel } from "@/lib/tenantAddress";
import { compact, featureTerms, jump, matches, shortcuts } from "./consoleShortcuts";
import { devicePlatforms, purposes } from "./devices/options";
import type { Context, Filter, Tab } from "@/lib/types";
import type { Operator, Tab as PlatformTab } from "./operator/options";
import type { MenuItem } from "./WorkspaceNavigation";

export type SearchScope =
  | { area: "admin"; ctx: Context; items: MenuItem<Tab>[] }
  | { area: "platform"; user: Operator; items: MenuItem<PlatformTab>[] };

type Named = { id: string; name: string };
type Located = Named & { site_name: string; site_id: string };
export type Matches = {
  has_more?: boolean;
  applications?: (NonNullable<Filter["application"]> & {
    name: string | null; site_name: string; starts: number; state: RequestState;
  })[];
  people?: (Named & { employee_no: string; affiliation: string; locations?:string[] })[];
  bookings?: { id: string; service: string; starts: number; site_name: string; user_name: string | null }[];
  events?: (Located & { starts: number })[];
  resources?: (Named & { kind: "item" | "room"; site_name: string })[];
  clubs?: (Located & { field: string })[];
  organizations?: (Named & { slug: string; paused?: boolean })[];
  approvals?: { device_id: string; device: string; site: string; organization: string; account: string | null }[];
  inquiries?: { receipt: string }[];
};
export type Match = {
  key: string;
  title: string;
  hint: string;
  icon: LucideIcon;
} & ({visit: () => void; href?: never} | {href: string; visit?: never});
type Group = { label: string; rows: Match[] };

const join = (...text: (string | null)[]) => text.filter(Boolean).join(" · ");
export const pageSize = 5;
type Slice = <T>(rows:T[]) => T[];
const platformNames = { android:"안드로이드 갤럭시", ios:"아이폰", ipados:"아이패드", windows:"윈도우 PC" };

function adminResults(ctx: Context, term: string, data: Matches, slice: Slice): Group[] {
  const { go, site } = ctx;
  const sites = ctx.sites.filter(s => (!site || s.id === site) &&
    (s.id === term.toLowerCase() || matches(term, s.name, s.location)));
  const kiosks = can(ctx.session, "kiosk") ? ctx.devices.filter(d => (!site || d.site_id === site)
    && (d.id === term.toLowerCase() || matches(term, d.name, d.site_name, d.kiosk_login ?? "", kioskLabel(d.kiosk_login ?? ""), devicePlatforms[d.platform],
      platformNames[d.platform], purposes[d.purpose], deviceStatus(d)))) : [];
  return [
    { label: "사용자", rows: (data.people ?? []).map(p => ({
      key: p.id, title: p.name, hint: join(p.employee_no, p.affiliation, p.locations?.join(", ") ?? ""), icon: UserRound,
      visit: () => go("people", { query: p.employee_no, user_id: p.id }),
    })) },
    { label: "사업장", rows: slice(sites).map(s => ({
      key: s.id, title: s.name, hint: s.location || "사업장 정보", icon: MapPin,
      visit: () => go("sites", { site_id: s.id }),
    })) },
    { label: "키오스크", rows: slice(kiosks).map(d => ({
      key: d.id, title: d.name, hint: join(d.site_name, kioskLabel(d.kiosk_login ?? "")), icon: Tablet,
      visit: () => go("devices", { device_id: d.id }),
    })) },
    { label: "예약", rows: (data.bookings ?? []).map(b => ({
      key: b.id, title: b.service, hint: join(b.user_name, b.site_name, stamp(b.starts)), icon: CalendarCheck,
      visit: () => go("bookings", { booking_id: b.id, label: "선택한 예약" }),
    })) },
    { label: "장소·물품", rows: (data.resources ?? []).map(r => ({
      key: r.id, title: r.name, hint: join(r.kind === "room" ? "장소" : "물품", r.site_name),
      icon: r.kind === "room" ? DoorOpen : Box,
      visit: () => go("applications", { resource_id: r.id, query: r.name }),
    })) },
    { label: "행사", rows: (data.events ?? []).map(e => ({
      key: e.id, title: e.name, hint: join(e.site_name, stamp(e.starts)), icon: CalendarDays,
      visit: () => go("applications", { event_id: e.id, site_id: e.site_id }),
    })) },
    { label: "신청 내역", rows: (data.applications ?? []).map(a => ({
      key: "application-"+a.id, title: a.name || applicationKinds[a.kind].title, icon: ClipboardList,
      hint: join(requestStatus(a.kind,a.state), a.site_name, stamp(a.starts)),
      visit: () => go("applications", {application:a}),
    })) },
    { label: "동아리", rows: (data.clubs ?? []).map(c => ({
      key: c.id, title: c.name, hint: join(c.site_name, c.field), icon: UsersRound,
      visit: () => go("clubs", { club_id: c.id, site_id: c.site_id }),
    })) },
  ];
}

function platformResults(user: Operator, term: string, data: Matches, slice: Slice): Group[] {
  const features = user.options.filter(o => matches(term, o.name, o.key, o.group,featureTerms[o.key]??""));
  return [
    { label: "기업·기관", rows: (data.organizations ?? []).map(org => ({
      key: org.id, title: org.name, hint: tenantLabel(org.slug) + "." + tenantDomain,
      icon: Building2, visit: jump(org.id),
    })) },
    { label: "기관 업무", rows: (data.organizations ?? []).filter(org=>!org.paused).map(org=>({
      key:"workspace-"+org.id, title:org.name+" 안에서 검색", hint:"기관별 권한으로 업무 검색 열기", icon:Search,
      href:"?workspace="+encodeURIComponent(org.id)+"#search",
    })) },
    { label: "기기 승인", rows: (data.approvals ?? []).map(d => ({
      key: d.device_id, title: d.device, hint: join(d.organization, d.site, kioskLabel(d.account ?? "")), icon: Tablet,
      visit: jump("approvals" + query({ device: d.device_id })),
    })) },
    { label: "도입 문의", rows: (data.inquiries ?? []).map(item => ({
      key: item.receipt, title: item.receipt, hint: "접수 내역", icon: Files,
      visit: jump("inquiries" + query({ receipt: item.receipt })),
    })) },
    { label: "사용 기능", rows: slice(features).map(f => ({
      key: "feature-"+f.key, title: f.name, hint: "사용 기관 보기", icon: Settings2,
      visit: jump("list" + query({ feature: f.key })),
    })) },
  ];
}

export function groups(scope: SearchScope, term: string, data: Matches = {}, page = 0) {
  const offset = page * pageSize;
  let more = !!data.has_more;
  const slice: Slice = rows => {
    if (rows.length > offset + pageSize) more = true;
    return rows.slice(offset, offset + pageSize);
  };
  const results = !term ? [] : scope.area === "admin"
    ? adminResults(scope.ctx, term, data, slice) : platformResults(scope.user, term, data, slice);
  if (!page) {
    const {rows,actions} = shortcuts(scope,term);
    const menu = {label:term ? "메뉴" : "메뉴 바로가기",rows};
    const tasks = {label:"업무 바로가기",rows:actions};
    const target = compact(term);
    const exact = (row:Match)=>compact(row.title)===target;
    const exactFirst = (a:Match,b:Match)=>Number(exact(b))-Number(exact(a));
    rows.sort(exactFirst);
    actions.sort(exactFirst);
    // An exact action should precede a catalog using the same words.
    const choices = actions.some(exact) ? [tasks,menu] : [menu,tasks];
    if (actions.some(exact) || rows.some(exact)) results.unshift(...choices);
    else results.push(...choices);
  }
  return {results:results.filter(group=>group.rows.length),more};
}
