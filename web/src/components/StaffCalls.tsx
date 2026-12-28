import { ExcelButton } from "./ExcelButton";
import { Empty, Loading, Modal, Pager, Pill } from "./Shared";
import { Picker } from "./Picker";
import { useState } from "react";
import { BellRing, Check } from "lucide-react";
import { errorText, query, request, segment, stamp, useResource } from "@/lib/api";
import type { Context, Device, Page } from "@/lib/types";

const language = { ko: "한국어", zh: "중국어", ja: "일본어", en: "영어" };

function Call({ ctx, device }: { ctx: Context; device: Device }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const call = device.assistance;
  if (!call) return null;
  const { id, requested_at, accepted } = call;
  async function update() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await request(`/devices/${segment(device.id)}/help`, "POST",
        { id, action: accepted ? "complete" : "accept" }, ctx.session.csrf);
      ctx.refresh(accepted ? "도움을 마쳤습니다." : "직원 호출을 확인했습니다.");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  return <div className="staff-call">
    {accepted ? <Check aria-hidden="true"/> : <BellRing aria-hidden="true"/>}
    <div>
      <strong>{accepted ? "응대 중" : "직원 호출"} · {device.site_name} / {device.name}</strong>
      <p>{stamp(requested_at, false)} · {language[call.language]} 안내 요청</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    {ctx.session.role !== "auditor" &&
      <button type="button" disabled={busy} className={accepted ? "btn" : "btn primary"} onClick={update}>
        {busy ? "처리 중" : accepted ? "응대 완료" : "호출 확인"}
      </button>}
  </div>;
}

export function StaffCalls({ ctx }: { ctx: Context }) {
  const calls = ctx.devices.filter(d => d.assistance && d.state === "paired")
    .sort((a, b) => (a.assistance?.requested_at ?? 0) - (b.assistance?.requested_at ?? 0));
  if (!calls.length) return null;
  return <section className="staff-calls" aria-label="키오스크 직원 호출" aria-live="polite">
    {calls.map(device => <Call key={device.assistance?.id} device={device} ctx={ctx} />)}
  </section>;
}

const statuses={waiting:"응대 대기",late:"미응답",active:"응대 중",done:"응대 완료"};
type Help = {
  id:string;device_id:string;site_name:string;device_name:string;language:keyof typeof language;
  state:keyof typeof statuses;requested_at:number;accepted_at:number|null;handler:string|null;
  can_handle:boolean;completed_at:number|null;finisher:string|null;
};

function History({ctx,close}:{ctx:Context;close:()=>void}){
  const [state,filter]=useState("open");
  const [index,select]=useState(0);
  const [busy,start]=useState("");
  const [error,fail]=useState("");
  const data=useResource<Page<Help>>("/help-calls"+query({state,site_id:ctx.site,limit:10,offset:index*10}),ctx.revision,15000);
  async function handle(row:Help){
    if(busy)return;
    start(row.id);
    fail("");
    try{
      await request("/help-calls/"+segment(row.device_id),"POST",{id:row.id,action:row.state==="active"?"complete":"accept"},ctx.session.csrf);
      if(index>0&&data.data?.items.length===1)select(index-1);
      ctx.refresh(row.state==="active"?"응대를 마쳤습니다.":"담당자로 배정됐습니다.");
    }catch(reason){fail(errorText(reason));}finally{start("");}
  }
  return <Modal title="직원 호출 내역" close={close}>
    <div className="export-row">
      <Picker label="응대 상태" value={state} onChange={v=>{select(0);filter(v);fail("");}} options={[
        {value:"open",label:"미처리 전체"},...Object.entries(statuses).map(([value,label])=>({value,label})),{value:"all",label:"전체 호출"}]}/>
      <ExcelButton ctx={ctx} name="직원호출" path={"/help-calls"+query({state,site_id:ctx.site,excel:"true"})}/>
    </div>
    <p>5분 안에 확인하지 못한 호출은 미응답에 남습니다. 이후 담당자가 이어서 처리할 수 있습니다.</p>
    {error&&<p className="error" role="alert">{error}</p>}
    {!data.data?<Loading shape="list" error={data.error}/>:!data.data.items.length?<Empty>조건에 맞는 호출이 없습니다.</Empty>:<>
      {data.data.items.map(row=><section className="review-entry" key={row.id}>
        <div className="actions wrap"><Pill tone={row.state==="late"?"warn":row.state==="done"?"good":"info"}>{statuses[row.state]}</Pill>
          <b>{row.site_name} · {row.device_name}</b></div>
        <p>{stamp(row.requested_at)} · {language[row.language]} 안내 요청</p>
        {row.handler&&<p>담당 {row.handler}{row.accepted_at?" · "+(row.accepted_at-row.requested_at).toLocaleString()+"초 만에 확인":""}</p>}
        {row.completed_at&&<p>완료 {row.finisher} · {stamp(row.completed_at)}</p>}
        {row.state!=="done"&&ctx.session.role!=="auditor"&&row.can_handle&&
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={()=>handle(row)}>
            {row.state==="active"?"응대 완료":row.state==="late"?"인계받기":"호출 확인"}</button>}
      </section>)}
      <Pager page={index} set={select} size={10} total={data.data.total}/>
    </>}
  </Modal>;
}

export function CallHistory({ctx}:{ctx:Context}){
  const [show,open]=useState(false);
  return <>
    <button className="btn" onClick={()=>open(true)}><BellRing/>호출 내역</button>
    {show&&<History ctx={ctx} close={()=>open(false)}/>}
  </>;
}
