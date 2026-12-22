"use client";

import { OrganizationBrand } from "./OrganizationBrand";
import Link from "next/link";
import type { LoadSlots } from "@/lib/booking";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Check, ChevronRight, Copy, RefreshCw } from "lucide-react";
import { RentalDetails } from "./RentalFields";
import { ApplicationFields } from "./ApplicationFields";
import { Brand, Loading, Modal } from "./Shared";
import { errorText, localDate } from "@/lib/api";
import {
  applicationKinds, available as canApply, consentVersion, firstKind, newReceipt, readSubmission, applicationStatus, requestTimes,
  type Catalog, type Kind, type Receipt,
} from "@/lib/applications";

async function post<T>(path: "slots"|"catalog"|"submit"|"cancel"|"receipt", data: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/v1/apply/"+path, {
    method:"POST", credentials:"omit", headers:{"Content-Type":"application/json"},
    body:JSON.stringify(data), signal, cache:"no-store", referrerPolicy:"no-referrer",
  });
  if (!response.ok) {
    const error = await response.json().catch(()=>null);
    throw new Error(typeof error?.detail === "string" ? error.detail : "신청 정보를 불러오지 못했습니다.");
  }
  return response.json();
}

function ReceiptView({siteKey,nonce,initial}: {siteKey:string;nonce:string;initial?:Receipt}) {
  const [now,updateTime]=useState(()=>Date.now()/1000);
  const [entry, show] = useState(initial);
  const [confirm, ask] = useState(false);
  const [copied, copy] = useState(false);
  const [revision, reload] = useState(0);
  const [error, fail] = useState("");
  useEffect(()=>{
    const abort = new AbortController();
    post<Receipt>("receipt",{key:siteKey,nonce},abort.signal).then(row=>{
      if (!abort.signal.aborted) { show(row); fail(""); }
    },err=>{ if (!abort.signal.aborted) fail(errorText(err)); });
    return ()=>abort.abort();
  },[nonce,siteKey,revision]);
  useEffect(()=>{
    if(!entry?.cancel_until||entry.cancel_until<=now)return;
    const id=window.setTimeout(()=>updateTime(Date.now()/1000),Math.max(100,Math.min(3600000,entry.cancel_until*1000-Date.now())));
    return ()=>window.clearTimeout(id);
  },[entry?.cancel_until,now]);
  if (!entry) return <Loading error={error}/>;
  const type = applicationKinds[entry.kind];
  const expired=entry.cancel_until!==undefined&&entry.cancel_until<=now;
  const cancelable = entry.state==="pending" || entry.state==="approved";
  return <section className="receipt" aria-labelledby="receipt-title">
    <header>
      <h2 id="receipt-title">{type.title} · {applicationStatus(entry)}</h2>
      <button className="icon" aria-label="신청 상태 새로고침" onClick={()=>reload(x=>x+1)}><RefreshCw/></button>
    </header>
    {entry.state==="pending" && <p>신청이 접수되었습니다. 담당자가 승인하면 이용할 수 있습니다.</p>}
    {entry.state==="approved" && <p>{entry.rental?"수령 기한 안에 물품을 받아 주세요. 기한이 지나면 신청이 자동으로 만료됩니다.":entry.event_id?"행사 신청이 완료되었습니다. 행사 시간에 맞춰 참여해 주세요.":"신청이 승인되었습니다. 이용 시간에 맞춰 방문해 주세요."}</p>}
    <dl className="application-details">
      {entry.event_name && <div><dt>행사</dt><dd>{entry.event_name} · {entry.event_location}</dd></div>}
      {entry.resource_name && <div><dt>{type.object}</dt><dd>{entry.resource_name}</dd></div>}
      {entry.kind!=="visitor" && <div><dt>{type.units}</dt><dd>{entry.quantity}{type.unit}</dd></div>}
      {entry.rental?<RentalDetails row={entry}/>:<div><dt>이용 일시</dt><dd>{requestTimes(entry)}</dd></div>}
      {entry.cancel_until&&<div><dt>취소 마감</dt><dd>{localDate(entry.cancel_until).replace("T"," ")} 전까지</dd></div>}
      <div><dt>접수 일시</dt><dd>{localDate(entry.submitted_at).replace("T"," ")}</dd></div>
      {entry.started_at && <div><dt>{type.start}</dt><dd>{localDate(entry.started_at).replace("T"," ")}</dd></div>}
      {entry.finished_at && <div><dt>{type.finish}</dt><dd>{localDate(entry.finished_at).replace("T"," ")}</dd></div>}
    </dl>
    {error && <p role="alert" className="notice error">{error}</p>}
    {cancelable && <>
      <p>이 주소로 신청 상태를 확인할 수 있습니다. 다른 사람과 공유하지 마세요.</p>
      <button type="button" className="btn primary" onClick={async()=>{
        try { await navigator.clipboard.writeText(location.href); copy(true); }
        catch { fail("브라우저 주소창에서 현재 주소를 복사해 주세요."); }
      }}>{copied?<><Check/>복사했습니다</>:<><Copy/>신청 확인 주소 복사</>}</button>
      {expired?<p>취소 마감이 지났습니다. 담당자에게 문의해 주세요.</p>:<button type="button" className="link negative" onClick={()=>ask(true)}>신청 취소</button>}
    </>}
    <a href={"/apply#"+siteKey}>다른 신청하기</a>
    {confirm && <Modal title="신청을 취소할까요?" close={()=>ask(false)} save="신청 취소" danger onSave={async()=>{
      show(await post<Receipt>("cancel",{key:siteKey,nonce}));
      fail("");ask(false);reload(x=>x+1);
    }}><p>{type.title} 신청을 취소하면 신청자 정보가 삭제됩니다. 다시 이용하려면 새로 신청해 주세요.</p></Modal>}
  </section>;
}

function ApplyForm({siteKey,info,done}: {siteKey:string;info:Catalog;done:(row:Receipt,code:string)=>void}) {
  const [kind, select] = useState<Kind>(()=>firstKind(info));
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const nonce = useRef("");
  const loadSlots=useCallback<LoadSlots>((data,signal)=>post("slots",{...data,key:siteKey},signal),[siteKey]);
  const available = canApply(info,kind);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !available) return;
    const form = event.currentTarget;
    const invalid = form.querySelector<HTMLElement>('[data-empty="true"],:invalid');
    if (invalid) {
      invalid.focus(); fail("필수 항목과 입력 형식을 확인해 주세요."); return;
    }
    setBusy(true); fail("");
    try {
      nonce.current ||= newReceipt();
      const body = readSubmission(new FormData(form),kind,nonce.current);
      const row = await post<Receipt>("submit",{...body,key:siteKey});
      done(row,nonce.current);
    } catch (err) { fail(errorText(err)); }
    finally { setBusy(false); }
  }
  return <>
    <h2>이용 신청</h2>
    <div className="apply-kinds" role="group" aria-label="신청 종류">
      {info.kinds.map(k=><button key={k} type="button" disabled={busy} aria-pressed={kind===k}
        onClick={()=>{ select(k);fail(""); }}>{applicationKinds[k].title}</button>)}
    </div>
    {available ? <form key={kind} onSubmit={submit} noValidate>
      <fieldset disabled={busy}>
        <ApplicationFields loadSlots={loadSlots} intake={info} kind={kind} organization={info.organization} />
      </fieldset>
      {error && <p role="alert" className="notice error">{error}</p>}
      <button className="btn primary" disabled={busy} type="submit">{busy?"접수 중":kind==="visitor"?"참가 신청":applicationKinds[kind].title+" 신청"}<ChevronRight/></button>
    </form> : <p className="empty">현재 이 지점에서 신청할 수 있는 {kind==="room"?"장소가":kind==="visitor"?"행사가":"물품이"} 없습니다.</p>}
  </>;
}

function PublishedPortal({siteKey,code,update}: { siteKey:string; code?:string; update:(key:string)=>void }) {
  const [info, set] = useState<Catalog>();
  const [error, fail] = useState("");
  const [receipt, confirm] = useState<{row:Receipt; nonce:string}>();
  useEffect(()=>{
    const abort = new AbortController();
    post<Catalog>("catalog",{key:siteKey},abort.signal).then(data=>{
      if (abort.signal.aborted) return;
      if (data.consent!==consentVersion || data.retention_days!==30) fail("신청 안내가 변경되었습니다. 페이지를 다시 열어 주세요.");
      else set(data);
    },err=>{if(!abort.signal.aborted) fail(errorText(err));});
    return ()=>abort.abort();
  },[siteKey]);
  if (!info) return <Loading error={error}/>;
  return <OrganizationBrand name={info.organization} branding={info.branding}>
    <Link href="/" prefetch={false} aria-label="홈으로"><Brand/></Link>
    <div className="portal-site">
      <h1>{info.name}</h1>
      {info.location && <p>{info.location}</p>}
    </div>
    {code ? <ReceiptView key={code} siteKey={siteKey} nonce={code} initial={receipt?.nonce===code ? receipt.row : undefined}/> :
      <ApplyForm siteKey={siteKey} info={info} done={(row,secret)=>{
        const hash = siteKey+"/"+secret;
        history.replaceState(history.state,"","/apply#"+hash);
        confirm({row,nonce:secret}); update(hash); window.scrollTo({top:0});
      }}/>}
  </OrganizationBrand>;
}

export function PublicApplication() {
  const [fragment, set] = useState<string>();
  useEffect(()=>{
    const changed=()=>set(location.hash.slice(1));
    changed();
    window.addEventListener("hashchange",changed);
    return ()=>window.removeEventListener("hashchange",changed);
  },[]);
  const match = fragment?.match(/^([a-f0-9]{32}\.[a-f0-9]{32}\.[a-f0-9]{64})(?:\/([a-f0-9]{64}))?$/);
  return <main className="application-page">
    {!match?.[1]&&<Link href="/" prefetch={false} aria-label="홈으로"><Brand/></Link>}
    {fragment===undefined ? <Loading/> : match?.[1] ?
      <PublishedPortal key={match[1]} siteKey={match[1]} code={match[2]} update={set}/> :
      <div className="portal-site"><h1>사업장 신청 링크가 필요합니다</h1><p>방문할 사업장에서 받은 주소로 접속해 주세요.</p></div>}
  </main>;
}
