import type { FaceApproval } from "./faceApproval";
import type { Entitlements } from "./features";
import type { ApplicationSetup, ApplicationTab } from "./applicationNavigation";
import type { Kind, RequestState } from "./applications";

export interface Session extends Entitlements {
  platform?: boolean;
  expires_at: number;
  slug: string;
  kiosk_code?: string;
  login: string;
  role: "owner" | "manager" | "auditor";
  organization: string;
  org_id: string;
  site_id: string | null;
  csrf: string;
}

export interface Site {
  id: string;
  name: string;
  location: string;
  enabled: boolean;
  model_version: string | null;
  offline_seconds: number;
  revision: number;
  people_count: number;
  device_count: number;
}

export interface Permission {
  site_id: string;
  site_name: string;
  enabled: boolean;
  starts: number;
  ends: number;
  enrolled: boolean;
  local_enrolled: boolean;
  shared_enrolled?: boolean;
  service_only: boolean;
  basis: "consent" | "law" | null;
}

export interface Person {
  web_login?: string | null;
  id: string;
  name: string;
  employee_no: string;
  affiliation: string;
  enabled: boolean;
  permissions: Permission[];
}

export interface Device {
  face_approval?: FaceApproval | null;
  kiosk_login: string | null;
  assistance?: {
    id: string;
    requested_at: number;
    language: "ko" | "zh" | "ja" | "en";
    accepted: boolean;
  } | null;
  local_sync: boolean;
  id: string;
  name: string;
  site_id: string;
  site_name: string;
  purpose: "attendance" | "reservation" | "access";
  operator_expires: number | null;
  intake_paused?: boolean;
  operator_locked: boolean | null;
  platform: "android" | "ipados" | "ios" | "windows";
  state: "paired" | "new" | "blocked" | "wipe" | "wiped";
  online: boolean;
  last_seen: string | null;
  trusted_until: number | null;
  public_key_hash: string | null;
  app_version: string | null;
  model_version: string | null;
  approved_model: string | null;
  health: "ok" | "memory" | "thermal" | "camera" | "standby" | null;
  memory_mb: number | null;
}

export interface Model { version: string; approved_until: number; disabled: boolean }
export type Outcome = "approved" | "denied" | "reported" | "unconfirmed";
export interface Log {
  id: string;
  user_id: string | null;
  user_name: string | null;
  site_name: string;
  device_name: string;
  device_id: string;
  mode: "online" | "offline";
  occurred_at: number;
  result: Outcome;
  explanation: string;
}

export interface Hour extends Record<Outcome, number> { hour: number }
export interface Summary extends Record<Outcome, number> {
  attendance: number;
  redeemed: number;
  manual: number;
  scheduled: number;
  waiting: number;
  next_start: number | null;
  unique_visitors: number;
  offline_visits: number;
  visit_hours: {hour:number; attendance:number; redeemed:number}[];
  people: number;
  sites: number;
  devices: number;
  online: number;
  offline: number;
  errors: number;
  date: string;
  hours: Hour[];
}
export interface Page<T> { total: number; items: T[] }
export interface Audit {
  title:string; site_name:string|null;
  actor_name:string|null; actor_kiosk:string|null; target_name:string|null; target_kiosk:string|null;
  platform_actor?: boolean; id: string; action: string; created_at: string; target_id: string | null; actor_id: string }
export type VisitPurpose = "attendance" | "reservation";
interface ServiceEntry {
  id: string;
  user_id: string;
  user_name: string | null;
  site_id: string;
  site_name: string;
  affiliation: string | null;
  service: string | null;
}

export interface Booking extends ServiceEntry {
  moved?: boolean;
  service: string;
  starts: number;
  ends: number;
  canceled_at: string | null;
  used_at: number | null;
}

export interface Visit extends ServiceEntry {
  revision: number;
  voided: boolean;
  late: boolean;
  day: string;
  moment: number;
  purpose: VisitPurpose;
  method: "face" | "operator" | "local_face" | "local_operator" | "qr" | "kiosk_login";
  mode: "online" | "offline";
  employee_no: string | null;
  device_name: string | null;
  reservation_id: string | null;
}

export type Tab = "dashboard" | "visits" | "bookings" | "applications" | "clubs" | "forms" | "sites" | "people" | "devices" | "logs" | "audit" | "performance";
export interface Filter {
  trends?: boolean;
  applicationTab?: ApplicationTab;
  setup?: ApplicationSetup;
  application?: { id: string; site_id: string; kind: Kind; version: number };
  peoplePanel?: "members" | "signup";
  sitePanel?: "new" | "approve";
  site_id?: string; club_id?: string; booking_id?: string; resource_id?: string; event_id?: string;
  kind?:Kind; requestState?: RequestState; query?:string; add?: boolean; day?:string; purpose?:VisitPurpose; user_id?: string; device_id?: string; label?: string; result?: Outcome }
export interface Context {
  session: Session;
  sites: Site[];
  devices: Device[];
  site: string;
  revision: number;
  demo: boolean;
  refresh: (message?: string) => void;
  go: (page: Tab, filter?: Filter) => void;
  changeSite: (id: string) => void;
}
