"use client";

import { can } from "@/lib/features";
import { useState } from "react";
import { query, request, useResource } from "@/lib/api";
import { exampleRules, type RuleResult, type Rules } from "@/lib/booking";
import type { ManagedAsset } from "@/lib/applications";
import { enabledSites, SiteChoice, type ManagementProps } from "./ApplicationSettings";
import { validateConditions } from "@/lib/conditions";
import { BookingImpact, type Impact, type Review } from "./BookingImpact";
import { CalendarEditor, validateCalendar } from "./CalendarEditor";
import { PolicyPreview } from "./PolicyPreview";
import { RoomPartySettings } from "./RoomPartySettings";
import { ConditionsEditor } from "./ConditionsEditor";
import { Picker } from "./Picker";
import { Numeric, Toggle } from "./PolicyControls";
import { Modal, Loading } from "./Shared";

export function BookingSettings({ctx,close}:ManagementProps) {
  const sites=enabledSites(ctx);
  const [site,choose]=useState(sites[0]?.id??"");
  const [room,select]=useState("");
  const [edit,modify]=useState<Rules|null>(null);
  const [active,enable]=useState<boolean>();
  const [review,inspect]=useState<Review>();
  const assets=useResource<ManagedAsset[]>("/resources"+query({site_id:site}),ctx.revision);
  const url="/booking-rules/"+site+query({resource_id:room});
  const {data,error}=useResource<RuleResult>(url,ctx.revision);
  const draft=edit??data?.settings??data?.inherited??exampleRules(data?.limit??0,30);
  const conditions=draft.conditions??{};
  const custom=active??!!data?.settings;
  return <><Modal title="예약 시간·제한 설정" close={close}
    extra={custom&&data&&<PolicyPreview ctx={ctx} site={site} kind="room" assets={assets.data??[]} chosen={room} settings={draft} limit={data.limit}/>}
    onSave={data?async values=>{
    const rules=values.has("custom")?draft:null;
    if(rules){
      validateCalendar(rules,data.limit);
      validateConditions(conditions,"room",assets.data?.find(a=>a.id===room)?.units);
      if(rules.walk_in){
        if(!rules.automatic||!rules.same_day||rules.notice||conditions.channels&&!conditions.channels.includes("kiosk"))
          throw Error("현장 이용을 켜려면 키오스크 접수, 당일 예약, 즉시 확정을 허용하고 사전 마감을 0분으로 설정하세요.");
        if((rules.walk_minimum??0)>rules.maximum)throw Error("최소 현장 이용 시간은 최대 이용 시간 이내로 입력하세요.");
      }
    }
    const body={revision:data.revision,settings:rules};
    const load=(offset:number)=>request<Impact>("/booking-rules/"+site+"/conflicts"+query({resource_id:room,offset}),"POST",body,ctx.session.csrf);
    const approve=async(keep_existing?:string)=>{
      await request(url,"PUT",{...body,keep_existing},ctx.session.csrf);
      close();ctx.refresh("대관 예약 설정을 저장했습니다.");
    };
    const initial=await load(0);
    if(initial.total)inspect({initial,load,approve});
    else await approve();
  }:undefined}>
    <div className="policy-target">
      <SiteChoice sites={sites} value={site} choose={s=>{choose(s);select("");modify(null);enable(undefined);}}/>
      <label>적용 범위<Picker label="적용 범위" value={room} onChange={r=>{select(r);modify(null);enable(undefined);}} options={[
        {value:"",label:"사업장 기본값"},...(assets.data??[]).filter(r=>r.kind==="room").map(r=>({value:r.id,label:r.name})),
      ]}/></label>
    </div>
    {assets.error&&<p className="notice error">{assets.error}</p>}
    {data?<section key={url} className="policy-editor">
      <label className="check"><input type="checkbox" name="custom" checked={custom}
        onChange={e=>enable(e.target.checked)}/>{room?"이 장소에 별도 규칙 적용":"사업장 기본 예약 규칙 적용"}</label>
      <p>{room?"별도 규칙을 해제하면 사업장 기본값으로 돌아갑니다.":"별도 규칙이 없는 장소에 적용합니다. 기존 신청의 취소 마감은 바뀌지 않습니다."}</p>
      {custom&&<>
        <CalendarEditor draft={draft} update={patch=>modify({...draft,...patch})} limit={data.limit}/>
        {can(ctx.session,"frontdesk")&&<>
          <h3>현장 입장</h3>
          <Toggle value={draft.walk_in} change={walk_in=>modify({...draft,walk_in})}>키오스크에서 빈 장소 즉시 이용 허용</Toggle>
          {draft.walk_in&&<>
            <div className="policy-grid">
              <label>이용 종료 기준<Picker label="이용 종료 기준" value={draft.walk_end??"duration"} options={[
                {value:"duration",label:"입장부터 선택한 시간만큼"},
                {value:"boundary",label:"예약 시간표에 맞춰 종료"},
                {value:"choice",label:"이용자가 두 방식 중 선택"},
              ]} onChange={v=>{
                if(v==="boundary"||v==="duration"||v==="choice")modify({...draft,walk_end:v});
              }}/></label>
              <Numeric label="최소 현장 이용 시간 (분)" value={draft.walk_minimum} max={draft.maximum}
                change={walk_minimum=>modify({...draft,walk_minimum})}/>
            </div>
            <p>{draft.walk_end==="boundary"?"예약 시간표의 직전 시작 시각부터 이용 시간을 계산합니다.":draft.walk_end==="choice"?
              "입장 시각과 예약 시간표의 직전 시작 시각 중에서 계산 기준을 선택할 수 있습니다.":"신청이 끝난 시각부터 선택한 시간만큼 이용합니다."}
              {" "}최소 시간을 0으로 두면 1분 미만도 허용합니다. 다음 예약과 준비·정리 시간은 보호합니다.</p>
            <p>키오스크 접수, 당일 예약, 즉시 확정을 켜고 사전 마감을 0분으로 설정하세요.</p>
          </>}
        </>}
        <RoomPartySettings options={draft.roster} accounts={can(ctx.session,"member")} change={roster=>modify({...draft,roster})}/>
        <h3>세부 이용 조건</h3>
        <ConditionsEditor ctx={ctx} site={site} kind="room" units={assets.data?.find(a=>a.id===room)?.units} automatic={draft.automatic} rules={conditions}
          update={patch=>modify({...draft,conditions:{...conditions,...patch}})}/>
      </>}
    </section>:<Loading shape="form" error={error}/>}
  </Modal>
    {review&&<BookingImpact review={review} close={()=>inspect(undefined)}/>}
  </>;
}
