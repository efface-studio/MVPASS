import {syncSessionClock} from "./session";

export class ClosedPortalError extends Error {}

export async function post<T>(path: "slots"|"adjust"|"change-slots"|"catalog"|"submit"|"cancel"|"receipt", data: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/v1/apply/"+path, {
    method:"POST", credentials:"omit", headers:{"Content-Type":"application/json"},
    body:JSON.stringify(data), signal, cache:"no-store", referrerPolicy:"no-referrer",
  });
  if (!response.ok) {
    const error = await response.json().catch(()=>null);
    const message=typeof error?.detail === "string" ? error.detail : "신청 정보를 불러오지 못했습니다.";
    if([401,403,404,410].includes(response.status))throw new ClosedPortalError(message);
    throw new Error(message);
  }
  if(path==="catalog"&&!signal?.aborted)syncSessionClock(response);
  return response.json();
}
