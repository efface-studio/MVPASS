import { useEffect, useState } from "react";
import { memberRead } from "./memberLoad";
import {announceSessionChange,sessionEvent,syncSessionClock,type Area} from "./session";

export const workspaceEndpoint = (org: string) => "/organizations/" + encodeURIComponent(org) + "/workspace";

// The full workspace and the operator's member view each bind only one
// organization. Never fall back to a tenant cookie after releasing that proof.
type Workspace = { org: string; proof: string; csrf: string };
let activeWorkspace: Readonly<Workspace> | undefined;
let workspaceDocument = false;
export function bindWorkspace(value: Workspace) {
  if (activeWorkspace) throw new Error("이미 관리 중인 기관이 있습니다.");
  workspaceDocument = true;
  activeWorkspace = value;
  return () => { if (activeWorkspace === value) activeWorkspace = undefined; };
}

function destination(area: Area, path: string, headers: Headers, method = "GET", csrf?: string) {
  const workspace = area === "admin" && activeWorkspace;
  if (!workspace) {
    if (area === "admin" && workspaceDocument) {
      throw new Error("기관 업무가 종료되었습니다. 기관을 다시 선택해 주세요.");
    }
    if (csrf) headers.set("X-CSRF", csrf);
    return "/v1/" + area + path;
  }
  if (method !== "GET" && csrf !== workspace.proof) {
    throw new Error("관리 중인 기관이 변경되었습니다. 기관을 다시 선택해 주세요.");
  }
  headers.set("X-Workspace", workspace.proof);
  if (method !== "GET") headers.set("X-CSRF", workspace.csrf);
  return "/v1/platform" + workspaceEndpoint(workspace.org) + path;
}

export const memberAccessChanged="mvpass:member:access";
function detail(body:unknown,fallback:string){
  return body&&typeof body==="object"&&"detail" in body&&typeof body.detail==="string"?body.detail:fallback;
}

export function errorText(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : "서버 연결을 확인하고 다시 시도해 주세요.";
}

export async function request<T>(path: string, method = "GET", data?: unknown, csrf?: string, signal?: AbortSignal, area: Area = "admin"): Promise<T> {
  const headers = new Headers();
  if(area==="member"){
    const slug=new URLSearchParams(location.search).get("org");
    if(slug && /^[a-z0-9-]{1,63}$/.test(slug)) headers.set("X-Organization",slug);
  }
  const url = destination(area, path, headers, method, csrf);
  if (data !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(url, {
    method, headers, signal, cache: "no-store", credentials: "same-origin",
    body: data !== undefined ? JSON.stringify(data) : undefined,
  });
  if (!response.ok) {
    const managed = area === "admin" && headers.has("X-Workspace");
    if (!signal?.aborted && path !== "/login" && (response.status === 401 ||
        (managed && path === "/me" && (response.status === 403 || response.status === 404)))) {
      window.dispatchEvent(new Event(sessionEvent(managed ? "platform" : area)));
    }
    // Only a rejected session check signals that the institution or member service went away.
    if(!signal?.aborted&&area==="member"&&path==="/me"&&method==="GET"&&(response.status===403||response.status===404)){
      window.dispatchEvent(new Event(memberAccessChanged));
    }
    if (response.status === 403 && area === "admin" && path !== "/me") window.dispatchEvent(new Event("fp:permissions"));
    throw new Error(detail(await response.json().catch(()=>null),"요청을 처리하지 못했습니다. 다시 시도해 주세요."));
  }
  if(path==="/me"||path==="/login"||path==="/session"||path==="/oauth/complete")syncSessionClock(response);
  if(method==="POST"&&["/login","/logout","/withdraw","/oauth/connect"].includes(path))announceSessionChange(area);
  if(method==="POST"&&path==="/activate")announceSessionChange(area,"check");
  if(method==="PUT"&&path==="/account/password")announceSessionChange(area);
  if(method==="PUT"&&path==="/password"&&area==="member")announceSessionChange(area);
  if(method==="POST"&&path==="/recovery/password")announceSessionChange(area,"check");
  if (response.status === 204) return undefined as T;
  return response.json();
}

export function query(params: Record<string, string | number | undefined>) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== "" && value !== undefined) q.set(key, String(value));
  }
  return q.size ? "?" + q : "";
}

type Resource<T> = { data?: T; error?: string; updated?: number; retry?: () => void };

export function useResource<T>(path: string | null, revision: number, period = 0, area: Area = "admin"): Resource<T> {
  const [state, set] = useState<Resource<T> & { path: string }>({ path: "" });
  useEffect(() => {
    if (path === null) return;
    const endpoint = path;
    const abort = new AbortController();
    let loading = false;
    function retry() {
      if (loading || abort.signal.aborted) return;
      set({ path: endpoint });
      void load();
    }
    async function load() {
      if (loading || abort.signal.aborted) return;
      loading = true;
      try {
        const read=(signal:AbortSignal)=>request<T>(endpoint,"GET",undefined,undefined,signal,area);
        const data=await (area==="member"?memberRead(abort.signal,read):read(abort.signal));
        if(area==="member"&&data==null)throw new Error("정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
        if (!abort.signal.aborted) set({ path: endpoint, data, updated: Date.now() });
      } catch (err) {
        if (!abort.signal.aborted) set({ path: endpoint, error: errorText(err), ...(area === "member" ? { retry } : {}) });
      } finally { loading = false; }
    }
    void load();
    const tick = () => { if (!document.hidden) void load(); };
    const timer = period ? window.setInterval(tick, period) : undefined;
    if (period) document.addEventListener("visibilitychange", tick);
    return () => { abort.abort(); clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [path, revision, period, area]);
  return path === state.path ? state : {};
}

export function stamp(seconds: number, full = true) {
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", ...(full && { month: "2-digit", day: "2-digit" }),
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(seconds * 1000);
}

export function localDate(seconds: number) {
  return new Date(seconds * 1000 + 9 * 3600000).toISOString().slice(0, 16);
}
export function koreanTime(raw: string) {
  return Math.floor(Date.parse(raw + "+09:00") / 1000);
}
export function textField(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}
export const segment = (id: string) => encodeURIComponent(id);

type SheetOptions = { area?: "admin"|"platform" } |
  {csrf:string;selection:{ids:string[];site_id?:string;day?:string} |
    {programs:{name:string;team:number;target:number|null;field:string;project:string}[]}};
export async function exportSheet(path: string, name: string, options:SheetOptions={}) {
  const headers = new Headers();
  const selected="selection" in options;
  const area=selected?"admin":options.area??"admin";
  const method=selected?"POST":"GET";
  const urlPath=destination(area,path,headers,method,selected?options.csrf:undefined);
  if(selected)headers.set("Content-Type","application/json");
  const response = await fetch(urlPath,{ headers,method,body:selected?JSON.stringify(options.selection):undefined,cache:"no-store",credentials:"same-origin" });
  if (response.status === 401) window.dispatchEvent(new Event(sessionEvent(headers.has("X-Workspace") ? "platform" : area)));
  if (response.status === 403 && headers.has("X-Workspace")) window.dispatchEvent(new Event("fp:permissions"));
  if (!response.ok) {
    throw new Error(detail(await response.json().catch(()=>null),"내려받을 수 없습니다. 잠시 후 다시 시도해 주세요."));
  }
  if(name.endsWith(".xlsx")&&!response.headers.get("Content-Type")?.includes("spreadsheetml.sheet")){
    throw new Error("Excel 파일을 받지 못했습니다. 새로고침 후 다시 시도해 주세요.");
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
