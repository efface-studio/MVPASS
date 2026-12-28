"use client";

import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { bindWorkspace, errorText, request, workspaceEndpoint } from "@/lib/api";
import type { Session } from "@/lib/types";
import AdminWorkspace from "../AdminWorkspace";
import { SessionBoundary } from "../SessionBoundary";
import { Loading } from "../Shared";
import type { Operator } from "./options";
import "../../app/requests.css";
import "../../app/admin/applications.css";
import "../../app/admin/devices.css";
import "../../app/admin/management.css";

function leave() {
  // Leave this document, including its workspace proof and any in-flight forms.
  location.replace(location.pathname + "#list");
}

export default function OrganizationWorkspace({ org, user }: { org: string; user: Operator }) {
  const [session, setSession] = useState<Session>();
  const [error, fail] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let release: (() => void) | undefined;
    async function start() {
      try {
        const result = await request<Session>(
          workspaceEndpoint(org), "POST", {}, user.csrf, controller.signal, "platform",
        );
        if (controller.signal.aborted) return;
        if (!result.platform || result.org_id !== org || !result.csrf || result.login !== user.login) {
          throw new Error("선택한 기관과 운영자 정보를 확인할 수 없습니다.");
        }
        release = bindWorkspace({ org, proof: result.csrf, csrf: user.csrf });
        document.title = result.organization + " · 무브패스 서비스 운영";
        setSession(result);
      } catch (err) {
        if (!controller.signal.aborted) fail(errorText(err));
      }
    }
    void start();
    return () => { controller.abort(); release?.(); };
  }, [org, user]);

  if (error) return <main className="op-signin session-interrupted">
    <h1>기관 업무를 열 수 없습니다</h1>
    <p role="alert">{error}</p>
    <a className="btn" href={location.pathname + "#list"}><ArrowLeft/>기관 목록</a>
  </main>;
  if (!session) return <Loading shape="shell"/>;
  return <SessionBoundary area="admin" listenAs="platform" session={session} update={next=>{
    if (!next?.platform || next.org_id !== org) { leave(); return; }
    if (next.revision !== session.revision) setSession(next);
  }}>
    <AdminWorkspace key={session.revision} session={session} demo={false} operatorCsrf={user.csrf} signOut={leave}/>
  </SessionBoundary>;
}
