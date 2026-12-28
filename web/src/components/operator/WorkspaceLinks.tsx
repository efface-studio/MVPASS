import { ArrowRight, Users } from "lucide-react";
import type { Customer } from "./options";

export function WorkspaceLinks({ org, detail = false }: { org: Customer; detail?: boolean }) {
  if (!org.enabled) return null;
  const base = "?workspace=" + encodeURIComponent(org.id);
  return <div className={detail ? "op-workspace-actions" : "op-workspace-links"}>
    {org.features.includes("people") && <a className={detail ? "btn" : undefined}
      href={base+"#people"} aria-label={org.name+" 사용자 관리"}><Users aria-hidden/>사용자 관리</a>}
    <a className={detail ? "btn primary" : undefined}
      href={base+"#dashboard"} aria-label={org.name+" 기관 업무 열기"}>
      기관 업무{detail && " 열기"}<ArrowRight aria-hidden/>
    </a>
  </div>;
}
