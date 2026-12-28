"use client";

import { tenantLink } from "@/lib/tenantAddress";
import { OrganizationBrand } from "./OrganizationBrand";
import Link from "next/link";
import type { LoadSlots, Slots } from "@/lib/booking";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, RefreshCw } from "lucide-react";
import { receiptAt,useReceiptClock } from "./useReceiptClock";
import { CancelReceipt, ReceiptActions } from "./ReceiptActions";
import { ApplyForm, ReceiptFacts } from "./ApplicationForm";
import { Brand } from "./Shared";
import { PortalLoading, PortalName } from "./member/Portal";
import { Campus } from "./member/Campus";
import { ScheduleActions } from "./member/ScheduleActions";
import { errorText } from "@/lib/api";
import {
  applicationKinds, applicationStatus, consentVersion,
  type Catalog, type Receipt,
} from "@/lib/applications";

import {ClosedPortalError,post} from "@/lib/portal";
import {memberRead} from "@/lib/memberLoad";
import {usesDirectory} from "@/lib/servicePolicy";
import {CenterCatalog} from "./center/CenterCatalog";

// The portal and the receipt are keyed by their link. Only a read can be
// replayed here. Submitting, changing and canceling always require user input.
function usePortalRead<T>(read:(signal:AbortSignal)=>Promise<T>,initial?:T){
  const [value,show]=useState(initial);
  const [issue,fail]=useState("");
  const [busy,wait]=useState(true);
  const [revision,update]=useState(0);
  const active=useRef<AbortController|null>(null);
  const failed=useCallback((cause:unknown)=>{
    if(cause instanceof ClosedPortalError)show(undefined);
    fail(errorText(cause));
    wait(false);
  },[]);
  useEffect(()=>{
    const task=new AbortController();
    active.current=task;
    memberRead(task.signal,read).then(data=>{
      if(task.signal.aborted)return;
      show(data);
      wait(false);
    },cause=>{
      if(task.signal.aborted)return;
      failed(cause);
    });
    return ()=>task.abort();
  },[read,revision,failed]);
  // Every receipt endpoint can revoke access. Stop any pending older read
  // before hiding the receipt, and let the caller handle ordinary errors.
  function rejectIfClosed(cause:unknown,signal?:AbortSignal):never{
    if(!signal?.aborted&&cause instanceof ClosedPortalError){
      active.current?.abort();
      failed(cause);
    }
    throw cause;
  }
  function refresh(next?:T){
    active.current?.abort();
    if(next!==undefined)show(next);
    fail("");wait(true);update(n=>n+1);
  }
  return {value,issue,busy,retry:()=>refresh(),refresh,rejectIfClosed};
}

function ReceiptView({siteKey,site,nonce,initial}: {siteKey:string;site:string;nonce:string;initial?:Receipt}) {
  const read=useCallback(async (signal:AbortSignal)=>{
    const data=await post<Receipt>("receipt",{key:siteKey,nonce},signal);
    if(!data||!Object.hasOwn(applicationKinds,data.kind)||!Number.isFinite(data.starts)||!Number.isFinite(data.ends)||typeof applicationStatus(data)!=="string"){
      throw new Error("신청 정보를 불러오지 못했어요. 다시 시도해 주세요.");
    }
    return data;
  },[siteKey,nonce]);
  const {value:row,issue,busy,retry,refresh,rejectIfClosed}=usePortalRead(read,initial);
  const now=useReceiptClock(row?[row]:[]);
  const [confirm, ask] = useState(false);
  const [copied, copy] = useState(false);
  const [copyError, warn] = useState("");
  if (!row) return <PortalLoading error={issue} retry={()=>{
    ask(false);copy(false);warn("");retry();
  }}/>;
  const {entry,status,eventEnded,canCancel,cancelClosed,reason}=receiptAt(row,now);
  const type = applicationKinds[entry.kind];
  const current = entry.state==="waiting" || entry.state==="pending" || entry.state==="approved" || entry.state==="in_use";
  return <section className="receipt" aria-labelledby="receipt-title">
    <header>
      <h2 id="receipt-title">{type.title} · {status}</h2>
      <button type="button" className="icon" aria-label="신청 상태 새로고침" disabled={busy} aria-busy={busy} onClick={retry}><RefreshCw/></button>
      {busy&&<span className="receipt-sync" role="status"><span className="sr-only">신청 상태를 확인하고 있어요.</span></span>}
    </header>
    {issue&&<div role="alert" className="receipt-update">
      <p><strong>마지막으로 확인한 내역입니다.</strong>{issue}</p>
      <button type="button" className="btn" onClick={retry}>다시 시도</button>
    </div>}
    {entry.state==="pending" && <p>신청이 접수되었습니다. 담당자가 승인하면 이용할 수 있습니다.</p>}
    {!eventEnded&&entry.state==="approved" && <p>{entry.rental?"수령 기한 안에 물품을 받아 주세요. 기한이 지나면 신청이 자동으로 만료됩니다.":entry.event_id?"행사 신청이 완료되었습니다. 행사 시간에 맞춰 참여해 주세요.":"신청이 승인되었습니다. 이용 시간에 맞춰 방문해 주세요."}</p>}
    <ReceiptFacts entry={entry}/>
    {!eventEnded&&<ScheduleActions entry={entry} site={site}/>}
    <ReceiptActions entry={entry} now={now} key={entry.version}
      load={(data,signal)=>post<Slots>("change-slots",{...data,key:siteKey,nonce},signal)
        .catch(cause=>rejectIfClosed(cause,signal))}
      send={body=>post<Receipt>("adjust",{...body,key:siteKey,nonce}).catch(rejectIfClosed)}
      done={refresh}/>
    {copyError && <p role="alert" className="notice error">{copyError}</p>}
    {current && <>
      <p>이 주소로 신청 상태를 확인할 수 있습니다. 다른 사람과 공유하지 마세요.</p>
      <button type="button" className="btn primary" onClick={async()=>{
        try { await navigator.clipboard.writeText(tenantLink(location.href)); warn(""); copy(true); }
        catch { copy(false); warn("브라우저 주소창에서 현재 주소를 복사해 주세요."); }
      }}>{copied?<><Check/>복사했습니다</>:<><Copy/>신청 확인 주소 복사</>}</button>
      {cancelClosed&&<p>{reason}</p>}
      {canCancel&&<button type="button" className="link negative" onClick={()=>ask(true)}>신청 취소</button>}
    </>}
    <a href={"/apply#"+siteKey}>다른 신청하기</a>
    {confirm && <CancelReceipt row={entry} now={now} close={()=>ask(false)} submit={async()=>{
      refresh(await post<Receipt>("cancel",{key:siteKey,nonce}).catch(rejectIfClosed));
      ask(false);
    }}><p>{type.title} 신청을 취소하면 신청자 정보가 삭제됩니다. 다시 이용하려면 새로 신청해 주세요.</p></CancelReceipt>}
  </section>;
}

type PublishedProps={siteKey:string;code?:string;initial?:Receipt;showReceipt:(row:Receipt,secret:string)=>void};

function PublishedPortal({siteKey,code,initial,showReceipt}:PublishedProps) {
  const loadSlots=useCallback<LoadSlots>((data,signal)=>post("slots",{...data,key:siteKey},signal),[siteKey]);
  const read=useCallback(async(signal:AbortSignal)=>{
    const data=await post<Catalog>("catalog",{key:siteKey},signal);
    if(!data?.name||!data.organization)throw new Error("신청 정보를 불러오지 못했어요. 다시 시도해 주세요.");
    return data;
  },[siteKey]);
  const {value:info,issue,retry}=usePortalRead(read);
  if (!info) return <PortalLoading error={issue} retry={retry}/>;
  if(info.consent!==consentVersion||info.retention_days!==30){
    return <PortalLoading error="신청 안내가 변경되었습니다. 페이지를 다시 열어 주세요."/>;
  }
  if(!code&&(!Array.isArray(info.kinds)||!Array.isArray(info.events)||!Array.isArray(info.resources))){
    return <PortalLoading error="신청 정보를 불러오지 못했어요." retry={retry}/>;
  }
  return <OrganizationBrand name={info.organization} branding={info.branding}>
    <Link href="/" prefetch={false} aria-label="홈으로"><Brand/></Link>
    <div className="portal-site portal-welcome">
      <div className="portal-caption">
        {info.organization!==info.name&&<p><PortalName text={info.organization}/></p>}
        <h1><PortalName text={info.name}/></h1>
        {info.location&&<span><PortalName text={info.location}/></span>}
      </div>
      <Campus/>
    </div>
    {code ? <ReceiptView key={code} site={info.name} siteKey={siteKey} nonce={code} initial={initial}/> :
      info.paused?<div role="status" className="notice"><strong>신규 신청을 잠시 쉬고 있어요.</strong><p>이전에 접수한 신청은 접수할 때 받은 확인 주소에서 조회하고 취소할 수 있어요.</p></div>:
      usesDirectory(info)?<CenterCatalog siteKey={siteKey} site={info.name} info={info} organization={info.organization} done={showReceipt}/>:
      <ApplyForm info={info} organization={info.organization} loadSlots={loadSlots} send={body=>post<Receipt>("submit",{...body,key:siteKey})} done={showReceipt}/>}
  </OrganizationBrand>;
}

export function PublicApplication() {
  // A new address can outlive an in-flight submission. Only its own result
  // may replace it. Returning to the form must also refresh availability.
  const visit=useRef(0);
  const [link,open]=useState<{fragment:string;visit:number;receipt?:Receipt}>();
  useEffect(()=>{
    const changed=()=>open({fragment:location.hash.slice(1),visit:++visit.current});
    changed();
    window.addEventListener("hashchange",changed);
    return ()=>{visit.current=0;window.removeEventListener("hashchange",changed);};
  },[]);
  const match = link?.fragment.match(/^([a-f0-9]{32}\.[a-f0-9]{32}\.[a-f0-9]{64})(?:\/([a-f0-9]{64}))?$/);
  return <main className="application-page public-application">
    {!match?.[1]&&<Link href="/" prefetch={false} aria-label="홈으로"><Brand/></Link>}
    {!link ? <PortalLoading/> : match?.[1] ?
      <PublishedPortal key={link.visit} siteKey={match[1]} code={match[2]} initial={link.receipt}
        showReceipt={(receipt,secret)=>{
          if(visit.current!==link.visit||location.hash.slice(1)!==link.fragment)return;
          const fragment=link.fragment+"/"+secret;
          history.replaceState(history.state,"","/apply#"+fragment);
          open({...link,fragment,receipt});
          window.scrollTo({top:0});
        }}/> :
      <div className="portal-site"><h1>사업장 신청 링크가 필요합니다</h1><p>방문할 사업장에서 받은 주소로 접속해 주세요.</p></div>}
  </main>;
}
