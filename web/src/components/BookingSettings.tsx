"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { localDate, query, request, textField, useResource } from "@/lib/api";
import { clock, exampleRules, type Hours, type RuleResult, type Rules } from "@/lib/booking";
import type { ManagedAsset } from "@/lib/applications";
import { enabledSites, SiteChoice, type ManagementProps } from "./ApplicationSettings";
import { CalendarField } from "./CalendarField";
import { Picker } from "./Picker";
import { Modal, Loading } from "./Shared";

const days=["월","화","수","목","금","토","일"];
const hours=(start=540,end=1080)=>({start,end});
function Time({label,value,set,end=false}:{label:string;value:number;set:(min:number)=>void;end?:boolean}){
  const [raw,change]=useState(clock(value));
  return <input type="text" aria-label={label} inputMode="numeric" maxLength={5} required placeholder="09:00"
    value={raw} pattern={end?"([01][0-9]|2[0-3]):[0-5][0-9]|24:00":"([01][0-9]|2[0-3]):[0-5][0-9]"}
    onFocus={event=>event.target.select()} onChange={event=>{
      let v=event.target.value;
      if(/^\d{3,4}$/.test(v))v=v.slice(0,2)+":"+v.slice(2);
      if(!/^[\d:]*$/.test(v))return;
      change(v);
      if(/^\d\d:\d\d$/.test(v))set(Number(v.slice(0,2))*60+Number(v.slice(3)));
    }}/>;
}

function Range({label,row,change}:{label:string;row:Hours;change:(h:Hours)=>void}){
  return <span className="policy-range">
    <Time label={label+" 시작"} value={row.start} set={start=>change({...row,start})}/>
    <span aria-hidden>–</span>
    <Time label={label+" 종료"} value={row.end} set={end=>change({...row,end})} end/>
  </span>;
}

function readRules(values:FormData,draft:Rules,limit:number) {
  if(!values.has("custom"))return null;
  const n=(key:string)=>Number(textField(values,key));
  const policy={...draft,maximum:n("maximum"),notice:n("notice"),
    advance_days:n("advance_days"),cancel_notice:n("cancel_notice")};
  if(!policy.weekly.some(Boolean))throw Error("운영하는 요일을 하나 이상 선택하세요.");
  if(policy.weekly.some(h=>h&&h.end-h.start<policy.interval))throw Error("요일별 운영 시간은 예약 단위보다 짧을 수 없습니다.");
  if(policy.blocks.some(b=>b.start>=b.end))throw Error("휴관·점검 종료 시간은 시작 시간 이후로 입력하세요.");
  if(policy.maximum<policy.interval||policy.maximum%policy.interval)throw Error("최대 이용 시간은 예약 단위의 배수로 입력하세요.");
  if(policy.advance_days>limit)throw Error("기관의 사전 예약 한도는 "+limit+"일입니다.");
  if(!policy.same_day&&!policy.advance_days)throw Error("당일 예약을 제외하려면 사전 예약 기간을 1일 이상으로 설정하세요.");
  if(policy.same_day&&!policy.cutoff)throw Error("당일 예약 마감을 00:00 이후로 설정하세요.");
  if(policy.notice>=(policy.advance_days+1)*1440)throw Error("신청 마감이 사전 예약 기간보다 깁니다.");
  return policy;
}

function Minutes({name,label,value,max=525600}:{name:string;label:string;value:number;max?:number}) {
  return <label>{label}<input type="number" name={name} inputMode="numeric" required min={0} max={max} step={1} defaultValue={value}/></label>;
}

function Editor({info,refId,change}:{info:RuleResult;refId:string;change:(next:Rules)=>void}){
  const [custom,enable]=useState(!!info.settings);
  const [draft,set]=useState(()=>info.settings??info.inherited??exampleRules(info.limit));
  const [ids,identify]=useState(()=>draft.blocks.map((_,i)=>i));
  function update(patch:Partial<Rules>){
    const next={...draft,...patch};set(next);change(next);
  }
  return <section className="policy-editor">
    <label className="check"><input type="checkbox" name="custom" checked={custom} onChange={e=>enable(e.target.checked)}/>
      {refId?"이 장소에 별도 규칙 적용":"사업장 기본 예약 규칙 적용"}</label>
    <p>{refId?custom?"이 장소에서는 아래 규칙을 사업장 기본값보다 우선 적용합니다.":info.inherited?"사업장 규칙을 따릅니다. 별도 설정을 해제하고 저장하면 기본값으로 돌아갑니다.":"현재 별도 시간 제한 없이 담당자가 승인합니다.":"별도 규칙이 없는 장소에 적용합니다. 기존 신청의 취소 마감은 바뀌지 않습니다."}</p>
    {custom&&<>
      <h3>요일별 운영 시간 <small>한국 시간 · 24시간제</small></h3>
      <p>휴관하는 요일은 선택을 해제하세요. 자정에 닫으면 종료 시간에 24:00을 입력하세요.</p>
      <div className="policy-week">{draft.weekly.map((row,i)=>{
        function replace(h:Hours|null){update({weekly:draft.weekly.map((v,j)=>j===i?h:v)});}
        return <div key={days[i]}>
          <label className="check"><input type="checkbox" checked={!!row} onChange={e=>replace(e.target.checked?hours():null)}/>{days[i]}요일</label>
          {row?<Range label={days[i]+"요일"} row={row} change={replace}/>:<small>휴관</small>}
        </div>;
      })}</div>
      <h3>이용 시간과 신청 마감</h3>
      <div className="policy-grid">
        <label>예약 단위<Picker label="예약 단위" value={String(draft.interval)}
          options={[10,15,20,30,60,90,120].map(n=>({value:String(n),label:n+"분"}))} onChange={v=>update({interval:Number(v)})}/></label>
        <Minutes label="최대 이용 시간 (분)" name="maximum" value={draft.maximum} max={1440}/>
        <Minutes label="사전 예약 기간 (일)" name="advance_days" value={draft.advance_days} max={info.limit}/>
        <Minutes label="신청 마감 (시작 몇 분 전)" name="notice" value={draft.notice}/>
        <Minutes label="취소 마감 (시작 몇 분 전)" name="cancel_notice" value={draft.cancel_notice}/>
        {draft.same_day&&<label>당일 예약 마감<Time label="당일 예약 마감" value={draft.cutoff} set={cutoff=>update({cutoff})} end/></label>}
      </div>
      <p>최대 {info.limit}일 전부터 신청할 수 있습니다. 마감을 0분으로 두면 이용 시작 전까지 신청·취소할 수 있습니다.</p>
      <label className="check"><input type="checkbox" checked={draft.same_day} onChange={e=>update({same_day:e.target.checked})}/>당일 예약 허용</label>
      <label className="check"><input type="checkbox" checked={draft.automatic} onChange={e=>update({automatic:e.target.checked})}/>담당자 승인 없이 즉시 확정</label>
      <h3>휴관일과 이용 제한 시간</h3>
      <p>하루 전체를 막으려면 00:00부터 24:00까지로 설정하세요. 사유는 관리자만 볼 수 있습니다.</p>
      {draft.blocks.map((block,i)=>{
        function patch(data:Partial<typeof block>){update({blocks:draft.blocks.map((v,j)=>i===j?{...v,...data}:v)});}
        const label="제한 "+(i+1);
        return <div className="policy-block" key={ids[i]}>
          <div className="policy-grid">
            <label>제한 날짜<CalendarField name={"block-"+i} label={label+" 날짜"} required defaultValue={block.day} onChange={day=>patch({day})}/></label>
            <label>제한 시간<Range label={label} row={block} change={patch}/></label>
          </div>
          <div className="actions"><input aria-label={label+" 사유"} placeholder="사유 (선택)" value={block.reason} maxLength={80} onChange={e=>patch({reason:e.target.value})}/>
            <button type="button" className="icon" aria-label={label+" 삭제"} onClick={()=>{
              identify(ids.filter((_,j)=>i!==j));update({blocks:draft.blocks.filter((_,j)=>i!==j)});
            }}><Trash2 size={17}/></button></div>
        </div>;
      })}
      <button className="btn" type="button" disabled={draft.blocks.length>=240} onClick={()=>{
        identify([...ids,Math.max(-1,...ids)+1]);update({blocks:[...draft.blocks,{day:localDate(Date.now()/1000).slice(0,10),start:0,end:1440,reason:""}]});
      }}><Plus/>휴관·점검 추가</button>
    </>}
  </section>;
}

export function BookingSettings({ctx,close}:ManagementProps) {
  const sites=enabledSites(ctx);
  const [site,choose]=useState(sites[0]?.id??"");
  const [room,select]=useState("");
  const [edit,modify]=useState<Rules|null>(null);
  const assets=useResource<ManagedAsset[]>("/resources"+query({site_id:site}),ctx.revision);
  const url="/booking-rules/"+site+query({resource_id:room});
  const {data,error}=useResource<RuleResult>(url,ctx.revision);
  return <Modal title="예약 시간·제한 설정" close={close} onSave={data?async values=>{
    const rules=readRules(values,edit??data.settings??data.inherited??exampleRules(data.limit),data.limit);
    await request(url,"PUT",{revision:data.revision,settings:rules},ctx.session.csrf);
    close();ctx.refresh("대관 예약 설정을 저장했습니다.");
  }:undefined}>
    <div className="policy-target">
      <SiteChoice sites={sites} value={site} choose={s=>{choose(s);select("");modify(null);}}/>
      <label>적용 범위<Picker label="적용 범위" value={room} onChange={r=>{select(r);modify(null);}} options={[
        {value:"",label:"사업장 기본값"},...(assets.data??[]).filter(r=>r.kind==="room").map(r=>({value:r.id,label:r.name})),
      ]}/></label>
    </div>
    {assets.error&&<p className="notice error">{assets.error}</p>}
    {data?<Editor key={url} info={data} refId={room} change={modify}/>:<Loading error={error}/>}
  </Modal>;
}
