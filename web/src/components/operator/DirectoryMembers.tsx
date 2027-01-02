import { useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import type { Context, Device, Filter, Session, Site } from "@/lib/types";
import { allowed, can } from "@/lib/features";
import { query, useResource } from "@/lib/api";
import { Loading } from "../Shared";
import { SitePicker } from "../WorkspaceBar";
import { People } from "../Management";
import { Visits } from "../Services";
import { OrganizationAccess } from "./OrganizationWorkspace";
import type { WorkspaceProps } from "./options";

type Props = {org:string; scopePicker:ReactNode; onSaved:(note:string)=>void} & WorkspaceProps;

function Members({session, revision, onSaved,scopePicker}:Pick<Props,"scopePicker"|"revision"|"onSaved"> & {session:Session}) {
  const [site, choose] = useState(session.site_id ?? "");
  const [visits, history] = useState<Filter>();
  const sites = useResource<Site[]>("/sites",revision,30000);
  const devices = useResource<Device[]>(can(session,"kiosk") ? "/devices"+query({site_id:site}) : null,revision,30000);
  if (!allowed(session,"people")) return <p role="alert" className="notice">이 기관은 사용자 기능을 이용하지 않습니다.</p>;
  if (!sites.data) return <Loading shape="table" error={sites.error}/>;
  const ctx: Context = {
    session, revision, site, sites:sites.data, devices:devices.data ?? [], demo:false,
    refresh:note=>onSaved(note??"사용자 정보를 새로 불러왔습니다."),
    changeSite:id=>{choose(id);history(undefined);},
    go:(tab,filter={})=>{
      if(!allowed(session,tab)) return;
      if(tab==="visits") history(filter);
      else if(tab==="people") history(undefined);
      else location.replace("?workspace="+encodeURIComponent(session.org_id)+"#"+tab);
    },
  };
  return <div className="op-members">
    <div className="staff-heading">
      {visits ? <button type="button" className="link" onClick={()=>history(undefined)}>
        <ArrowLeft size={17} aria-hidden/>사용자 목록
      </button> : <h2>사용자 목록</h2>}
      <SitePicker ctx={ctx}/>
    </div>
    <div hidden={Boolean(visits)}>
      <People key={site} ctx={ctx} scopePicker={scopePicker}/>
    </div>
    {visits && <Visits key={visits.user_id || "all"} ctx={ctx} filter={visits}/>}
  </div>;
}

export default function DirectoryMembers({org, user, onSaved, revision, scopePicker}:Props) {
  return <OrganizationAccess org={org} user={user} embedded key={org}>
    {session=><Members scopePicker={scopePicker} key={session.revision} session={session} revision={revision} onSaved={onSaved}/>}
  </OrganizationAccess>;
}
