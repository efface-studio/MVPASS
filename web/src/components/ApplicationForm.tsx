"use client";

import { useRef, useState, type FormEvent } from "react";
import { ChevronRight } from "lucide-react";
import type { LoadSlots } from "@/lib/booking";
import { ReceiptPolicy } from "./ReceiptActions";
import { errorText, localDate } from "@/lib/api";
import { focusInvalidControl } from "@/lib/forms";
import {
  applicationKinds, available as canApply, firstKind, newReceipt, readSubmission, requestTimes,
  type Intake, type Kind, type Receipt,
} from "@/lib/applications";
import { RentalDetails } from "./RentalFields";
import { ApplicationFields } from "./ApplicationFields";
import { ServiceIcon } from "./member/Portal";

export function ReceiptFacts({entry}:{entry:Receipt}){
  const type=applicationKinds[entry.kind];
  return (
    <dl className="application-details">
      {entry.decision&&<div><dt>반려 사유</dt><dd>{entry.decision}</dd></div>}
      {entry.promoted_at&&<div><dt>대기 확정</dt><dd>{localDate(entry.promoted_at).replace("T"," ")}</dd></div>}
      {entry.state==="waiting"&&<div><dt>대기 순서</dt><dd>{entry.position?entry.position+"번 · ":""}빈자리가 생기면 순서대로 확정됩니다. 신청 내역에서 확인해 주세요.</dd></div>}
      {entry.event_name && <div><dt>행사</dt><dd>{entry.event_name} · {entry.event_location}</dd></div>}
      {entry.resource_name && <div><dt>{type.object}</dt><dd>{entry.resource_name}</dd></div>}
      {entry.kind!=="visitor" && <div><dt>{type.units}</dt><dd>{entry.quantity}{type.unit}</dd></div>}
      {entry.rental?<RentalDetails row={entry}/>:<div><dt>이용 일시</dt><dd>{requestTimes(entry)}</dd></div>}
      <ReceiptPolicy row={entry}/>
      <div><dt>접수 일시</dt><dd>{localDate(entry.submitted_at).replace("T"," ")}</dd></div>
      {entry.started_at && <div><dt>{type.start}</dt><dd>{localDate(entry.started_at).replace("T"," ")}</dd></div>}
      {entry.finished_at && <div><dt>{type.finish}</dt><dd>{localDate(entry.finished_at).replace("T"," ")}</dd></div>}
    </dl>
  );
}

type Props={
  info:Intake;
  selected?:string;
  organization:string;
  member?:{name:string};
  loadSlots:LoadSlots;
  send:(body:ReturnType<typeof readSubmission>)=>Promise<Receipt>;
  done:(row:Receipt,code:string)=>void;
};

export function ApplyForm({info,selected,organization,member,loadSlots,send,done}:Props) {
  const [kind, select] = useState<Kind>(()=>firstKind(info));
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const nonce = useRef("");
  const available = canApply(info,kind);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !available) return;
    const form = event.currentTarget;
    if (focusInvalidControl(form)) {
      fail("필수 항목과 입력 형식을 확인해 주세요."); return;
    }
    setBusy(true); fail("");
    try {
      nonce.current ||= newReceipt();
      const body = readSubmission(new FormData(form),kind,nonce.current);
      const row = await send(body);
      done(row,nonce.current);
    } catch (err) { fail(errorText(err)); }
    finally { setBusy(false); }
  }
  return <>
    {!selected&&<><h2>이용 신청</h2>
    <div className="apply-kinds" role="group" aria-label="신청 종류">
      {info.kinds.map(k=><button key={k} type="button" disabled={busy} aria-pressed={kind===k}
        onClick={()=>{ select(k);fail("");nonce.current=""; }}><ServiceIcon service={k} size={36}/>{applicationKinds[k].title}</button>)}
    </div></>}
    {available ? <form key={kind} onSubmit={submit} noValidate>
      <fieldset disabled={busy}>
        <ApplicationFields selected={selected} loadSlots={loadSlots} intake={info} kind={kind} organization={organization}
          member={!!member} applicant={member} onChoose={()=>{fail("");nonce.current="";}}>
          {error&&<p role="alert" className="notice error">{error}</p>}
          <button className="btn primary" disabled={busy} type="submit">{busy?"접수 중":kind==="visitor"?"참가 신청":applicationKinds[kind].title+" 신청"}<ChevronRight/></button>
        </ApplicationFields>
      </fieldset>
    </form> : <p className="empty">현재 이 지점에서 신청할 수 있는 {kind==="room"?"장소가":kind==="visitor"?"행사가":"물품이"} 없습니다.</p>}
  </>;
}
