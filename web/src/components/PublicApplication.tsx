"use client";

import { OrganizationBrand } from "./OrganizationBrand";
import Link from "next/link";
import type { LoadSlots } from "@/lib/booking";
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, RefreshCw } from "lucide-react";
import { ReceiptActions } from "./ReceiptActions";
import { ApplyForm, ReceiptFacts } from "./ApplicationForm";
import { Brand, Modal } from "./Shared";
import { PortalLoading } from "./member/Portal";
import { Campus } from "./member/Campus";
import { ScheduleActions } from "./member/ScheduleActions";
import { errorText } from "@/lib/api";
import {
  applicationKinds, consentVersion, applicationStatus,
  type Catalog, type Receipt,
} from "@/lib/applications";

import {post} from "@/lib/portal";
import {usesDirectory} from "@/lib/servicePolicy";
import {CenterCatalog} from "./center/CenterCatalog";

function ReceiptView({siteKey,site,nonce,initial}: {siteKey:string;site:string;nonce:string;initial?:Receipt}) {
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
  if (!entry) return <PortalLoading error={error}/>;
  const type = applicationKinds[entry.kind];
  const expired=entry.cancel_until!==undefined&&entry.cancel_until<=now;
  const cancelable = entry.state==="waiting" || entry.state==="pending" || entry.state==="approved";
  return <section className="receipt" aria-labelledby="receipt-title">
    <header>
      <h2 id="receipt-title">{type.title} · {applicationStatus(entry)}</h2>
      <button className="icon" aria-label="신청 상태 새로고침" onClick={()=>reload(x=>x+1)}><RefreshCw/></button>
    </header>
    {entry.state==="pending" && <p>신청이 접수되었습니다. 담당자가 승인하면 이용할 수 있습니다.</p>}
    {entry.state==="approved" && <p>{entry.rental?"수령 기한 안에 물품을 받아 주세요. 기한이 지나면 신청이 자동으로 만료됩니다.":entry.event_id?"행사 신청이 완료되었습니다. 행사 시간에 맞춰 참여해 주세요.":"신청이 승인되었습니다. 이용 시간에 맞춰 방문해 주세요."}</p>}
    <ReceiptFacts entry={entry}/>
    <ScheduleActions entry={entry} site={site}/>
    <ReceiptActions entry={entry} key={entry.version} load={(data,signal)=>post("change-slots",{...data,key:siteKey,nonce},signal)}
      send={body=>post("adjust",{...body,key:siteKey,nonce})} done={next=>{show(next);fail("");reload(n=>n+1);}}/>
    {error && <p role="alert" className="notice error">{error}</p>}
    {(cancelable||entry.state==="in_use") && <>
      <p>이 주소로 신청 상태를 확인할 수 있습니다. 다른 사람과 공유하지 마세요.</p>
      <button type="button" className="btn primary" onClick={async()=>{
        try { await navigator.clipboard.writeText(location.href); copy(true); }
        catch { fail("브라우저 주소창에서 현재 주소를 복사해 주세요."); }
      }}>{copied?<><Check/>복사했습니다</>:<><Copy/>신청 확인 주소 복사</>}</button>
      {!cancelable||entry.cancel_allowed===false?null:expired?<p>취소 마감이 지났습니다. 담당자에게 문의해 주세요.</p>:<button type="button" className="link negative" onClick={()=>ask(true)}>신청 취소</button>}
    </>}
    <a href={"/apply#"+siteKey}>다른 신청하기</a>
    {confirm && <Modal title="신청을 취소할까요?" close={()=>ask(false)} save="신청 취소" danger onSave={async()=>{
      show(await post<Receipt>("cancel",{key:siteKey,nonce}));
      fail("");ask(false);reload(x=>x+1);
    }}><p>{type.title} 신청을 취소하면 신청자 정보가 삭제됩니다. 다시 이용하려면 새로 신청해 주세요.</p></Modal>}
  </section>;
}

function PublishedPortal({siteKey,code,update}: { siteKey:string; code?:string; update:(key:string)=>void }) {
  const loadSlots=useCallback<LoadSlots>((data,signal)=>post("slots",{...data,key:siteKey},signal),[siteKey]);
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
  if (!info) return <PortalLoading error={error}/>;
  function showReceipt(row:Receipt,secret:string){
    const hash=siteKey+"/"+secret;
    history.replaceState(history.state,"","/apply#"+hash);
    confirm({row,nonce:secret}); update(hash); window.scrollTo({top:0});
  }
  return <OrganizationBrand name={info.organization} branding={info.branding}>
    <Link href="/" prefetch={false} aria-label="홈으로"><Brand/></Link>
    <div className="portal-site portal-welcome">
      <div className="portal-caption">
        {info.organization!==info.name&&<p>{info.organization}</p>}
        <h1>{info.name}</h1>
        {info.location&&<span>{info.location}</span>}
      </div>
      <Campus/>
    </div>
    {code ? <ReceiptView key={code} site={info.name} siteKey={siteKey} nonce={code} initial={receipt?.nonce===code ? receipt.row : undefined}/> :
      usesDirectory(info)?<CenterCatalog siteKey={siteKey} site={info.name} info={info} organization={info.organization} done={showReceipt}/>:
      <ApplyForm info={info} organization={info.organization} loadSlots={loadSlots} send={body=>post<Receipt>("submit",{...body,key:siteKey})} done={showReceipt}/>}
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
  return <main className="application-page public-application">
    {!match?.[1]&&<Link href="/" prefetch={false} aria-label="홈으로"><Brand/></Link>}
    {fragment===undefined ? <PortalLoading/> : match?.[1] ?
      <PublishedPortal key={match[1]} siteKey={match[1]} code={match[2]} update={set}/> :
      <div className="portal-site"><h1>사업장 신청 링크가 필요합니다</h1><p>방문할 사업장에서 받은 주소로 접속해 주세요.</p></div>}
  </main>;
}
