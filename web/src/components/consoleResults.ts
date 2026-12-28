import {
  Box, Building2, CalendarCheck, CalendarDays, ChartColumn, DoorOpen, Files, List, MapPin,
  Settings2, Tablet, UserRound, UsersRound, type LucideIcon,
} from "lucide-react";
import { query, stamp } from "@/lib/api";
import { allowed, can } from "@/lib/features";
import { tenantDomain, tenantLabel } from "@/lib/tenantAddress";
import type { Context, Tab } from "@/lib/types";
import type { Operator, Tab as PlatformTab } from "./operator/options";
import type { MenuItem } from "./WorkspaceNavigation";

export type SearchScope =
  | { area: "admin"; ctx: Context; items: MenuItem<Tab>[] }
  | { area: "platform"; user: Operator; items: MenuItem<PlatformTab>[] };

type Named = { id: string; name: string };
type Located = Named & { site_name: string; site_id: string };
export type Matches = {
  people?: (Named & { employee_no: string; affiliation: string })[];
  bookings?: { id: string; service: string; starts: number; site_name: string; user_name: string | null }[];
  events?: (Located & { starts: number })[];
  resources?: (Named & { kind: "item" | "room"; site_name: string })[];
  clubs?: (Located & { field: string })[];
  organizations?: (Named & { slug: string })[];
  approvals?: { device_id: string; device: string; site: string; organization: string; account: string | null }[];
  inquiries?: { receipt: string }[];
};
export type Match = {
  key: string;
  title: string;
  hint: string;
  icon: LucideIcon;
  visit: () => void;
};
type Group = { label: string; rows: Match[] };

const join = (...text: (string | null)[]) => text.filter(Boolean).join(" · ");
const normalize = (text: string) => text.toLowerCase().replace(/[·\s]/g, "");
const matches = (term: string, ...fields: string[]) => fields.some(f => normalize(f).includes(normalize(term)));
const jump = (hash: string) => () => { location.hash = hash; };

function adminResults(ctx: Context, term: string, data: Matches): Group[] {
  const { go, site } = ctx;
  const sites = ctx.sites.filter(s => (!site || s.id === site) && matches(term, s.name, s.location));
  const kiosks = can(ctx.session, "kiosk") ? ctx.devices.filter(d => (!site || d.site_id === site)
    && matches(term, d.name, d.site_name, d.kiosk_login ?? "", d.platform)) : [];
  return [
    { label: "사용자", rows: (data.people ?? []).map(p => ({
      key: p.id, title: p.name, hint: join(p.employee_no, p.affiliation), icon: UserRound,
      visit: () => go("people", { query: p.employee_no }),
    })) },
    { label: "사업장", rows: sites.slice(0, 5).map(s => ({
      key: s.id, title: s.name, hint: s.location || "사업장 정보", icon: MapPin,
      visit: () => go("sites", { site_id: s.id }),
    })) },
    { label: "키오스크", rows: kiosks.slice(0, 5).map(d => ({
      key: d.id, title: d.name, hint: join(d.site_name, d.kiosk_login), icon: Tablet,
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
    { label: "동아리", rows: (data.clubs ?? []).map(c => ({
      key: c.id, title: c.name, hint: join(c.site_name, c.field), icon: UsersRound,
      visit: () => go("clubs", { club_id: c.id, site_id: c.site_id }),
    })) },
  ];
}

function platformResults(user: Operator, term: string, data: Matches): Group[] {
  const features = user.options.filter(o => matches(term, o.name, o.key, o.group));
  return [
    { label: "기업·기관", rows: (data.organizations ?? []).map(org => ({
      key: org.id, title: org.name, hint: tenantLabel(org.slug) + "." + tenantDomain,
      icon: Building2, visit: jump(org.id),
    })) },
    { label: "기기 승인", rows: (data.approvals ?? []).map(d => ({
      key: d.device_id, title: d.device, hint: join(d.organization, d.site, d.account), icon: Tablet,
      visit: jump("approvals" + query({ device: d.device_id })),
    })) },
    { label: "도입 문의", rows: (data.inquiries ?? []).map(item => ({
      key: item.receipt, title: item.receipt, hint: "접수 내역", icon: Files,
      visit: jump("inquiries" + query({ receipt: item.receipt })),
    })) },
    { label: "사용 기능", rows: features.slice(0, 5).map(f => ({
      key: f.key, title: f.name, hint: "사용 기관 보기", icon: Settings2,
      visit: jump("list" + query({ feature: f.key })),
    })) },
  ];
}

export function groups(scope: SearchScope, term: string, data: Matches = {}): Group[] {
  const results = !term ? [] : scope.area === "admin"
    ? adminResults(scope.ctx, term, data) : platformResults(scope.user, term, data);
  // Keep the original list search available for broad queries and pagination.
  const more: Match[] = [];
  if (scope.area === "admin") {
    if ((data.people?.length ?? 0) >= 2) more.push({
      key:"more-people", title:"사용자 검색 결과 전체 보기", hint:term, icon:List,
      visit:()=>scope.ctx.go("people",{query:term}),
    });
    if ((data.bookings?.length ?? 0) >= 2) more.push({
      key:"more-bookings", title:"예약 검색 결과 전체 보기", hint:term, icon:CalendarCheck,
      visit:()=>scope.ctx.go("bookings",{query:term}),
    });
  } else if ((data.organizations?.length ?? 0) >= 2) more.push({
    key:"more-orgs", title:"기관 검색 결과 전체 보기", hint:term, icon:List,
    visit:jump("list"+query({q:term})),
  });
  if (more.length) results.push({label:"전체 목록", rows:more});
  const menu = scope.area === "admin"
    ? scope.items.map(item => ({ ...item, visit: () => scope.ctx.go(item.id) }))
    : scope.items.map(item => ({ ...item, visit: jump(item.id) }));
  const rows: Match[] = menu.filter(m => !term || matches(term, m.label, m.group, m.short, m.id,
    m.id === "devices" ? "단말" : "",
    scope.area === "platform" && m.group === "업무" ? "서비스 운영" : ""))
    .map(m => ({ key: m.id, title: m.label, icon: m.icon, hint: m.group, visit: m.visit }));
  const canReadTrends = scope.area === "platform" || (scope.ctx.sites.length &&
    (allowed(scope.ctx.session, "visits") || allowed(scope.ctx.session, "applications")));
  if (term && canReadTrends && matches(term,"기간별 통계")) rows.push({
    key:"trends", title:"기간별 통계", hint:"운영 현황", icon:ChartColumn,
    visit:scope.area==="admin" ? ()=>scope.ctx.go("dashboard",{trends:true}) : jump("dashboard?view=trends"),
  });
  const menuGroup = { label: term ? "메뉴" : "메뉴 바로가기", rows };
  if (term && rows.some(m => m.title === term)) results.unshift(menuGroup);
  else results.push(menuGroup);
  return results.filter(group => group.rows.length);
}
