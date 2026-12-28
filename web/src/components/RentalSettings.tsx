"use client";

import { useState } from "react";
import { query, request, useResource } from "@/lib/api";
import type { ManagedAsset } from "@/lib/applications";
import { exampleRules } from "@/lib/booking";
import { can } from "@/lib/features";
import { defaultLoan, type Policy, type RentalRules } from "@/lib/rentals";
import { enabledSites, SiteChoice, type ManagementProps } from "./ApplicationSettings";
import { validateConditions } from "@/lib/conditions";
import { CalendarEditor, validateCalendar } from "./CalendarEditor";
import { PolicyPreview } from "./PolicyPreview";
import { ConditionsEditor } from "./ConditionsEditor";
import { Numeric, Toggle, include } from "./PolicyControls";
import { Picker } from "./Picker";
import { Modal, Loading } from "./Shared";

export function RentalSettings({ctx,close}:ManagementProps) {
  const sites=enabledSites(ctx);
  const [site,choose]=useState(sites[0]?.id??"");
  const [item,select]=useState("");
  const [active,enable]=useState<boolean>();
  const [edit,modify]=useState<RentalRules|null>(null);
  const assets=useResource<ManagedAsset[]>("/resources"+query({site_id:site}),ctx.revision);
  const items=(assets.data??[]).filter(r=>r.kind==="item"&&!r.archived);
  const asset=items.find(r=>r.id===item);
  const path=site?"/rental-rules/"+site+(item?"/"+item:""):null;
  const {data,error}=useResource<Policy>(path,ctx.revision);
  const membership=can(ctx.session,"member");
  const rule=edit??data?.settings??data?.inherited??defaultLoan;
  const controls=rule.members_only?{...rule.conditions,audience:"members" as const}:rule.conditions??{};
  const enabled=active??!!data?.settings;
  const scheduled=rule.mode==="scheduled";
  const links=items.filter(r=>r.id!==item);
  const automatic=scheduled?!!rule.calendar?.automatic:!rule.review;
  const update=(patch:Partial<RentalRules>)=>modify({...rule,...patch});
  const target=(id:string)=>{select(id);enable(undefined);modify(null);};
  const limit=data?.limit??0;
  const editorReady=data&&assets.data&&(!item||asset);
  return <Modal title="물품별 대여·수령 설정" close={close}
    extra={enabled&&editorReady&&<PolicyPreview ctx={ctx} site={site} kind="item" assets={items} chosen={item} settings={rule} limit={limit}/>}
    onSave={editorReady&&path?async()=>{
    if(rule.linked_ids.length>30)throw Error("연계 물품은 30종까지 선택하세요.");
    if(!membership&&data.settings?.members_only&&enabled)throw Error("회원 전용 조건은 회원 기능을 다시 연결한 후 변경하세요.");
    const settings=enabled?{...rule,pickup:rule.pickup.trim(),return_place:rule.return_place.trim()}:null;
    if(settings&&(!settings.pickup||!settings.return_place))throw Error("수령 장소와 반납 장소를 입력하세요.");
    if(settings)validateConditions(controls,"item");
    if(settings?.calendar)validateCalendar(settings.calendar,scheduled?limit:365);
    await request(path,"PUT",{settings,revision:data.revision},ctx.session.csrf);
    close();ctx.refresh("물품 대여 조건을 저장했습니다.");
  }:undefined}>
    <div className="policy-target">
      <SiteChoice sites={sites} value={site} choose={s=>{choose(s);target("");}}/>
      <label>물품 선택<Picker label="물품 선택" value={item} onChange={target}
        options={[{value:"",label:"사업장 기본값"},...items.map(r=>({value:r.id,label:r.name+" · 보유 "+r.units+"개"}))]}/></label>
    </div>
    {!editorReady?<Loading shape="form" error={assets.error||error}/>:<section key={path} className="policy-editor">
      <Toggle value={enabled} change={enable}>{item?"이 물품에 별도 대여 규칙 적용":"사업장 기본 대여 규칙 적용"}</Toggle>
      {!enabled?<p>{data.inherited?"사업장 기본값을 따릅니다.":"시작·종료 일시를 신청자가 선택하고 담당자가 승인합니다."} 기존 신청은 접수 당시 조건을 따릅니다.</p>:<>
        <p>{item?"이 물품에서만 사업장 기본값보다 우선 적용합니다.":"별도 규칙이 없는 모든 물품에 적용합니다. 보유 수량보다 많은 수량은 대여할 수 없습니다."}</p>
        <label>대여 방식<Picker label="대여 방식" value={scheduled?"scheduled":"instant"} onChange={value=>{
          const timed=value==="scheduled";
          update({mode:timed?"scheduled":"instant",review:false,return_in_hours:false,
            calendar:timed?(rule.calendar??exampleRules(limit)):null,
            conditions:{...controls,arrive_before:0,change_count:0,self_start:false}});
        }} options={[{value:"instant",label:"즉시 대여"},{value:"scheduled",label:"시간 예약 대여"}]}/></label>
        <p>{scheduled?"신청자가 가능한 시간을 선택합니다. 늦게 수령해도 예약 종료 시각은 유지됩니다.":
          "실제로 수령한 시점부터 대여 시간이 시작됩니다. 수령 기한 내에 받지 않으면 자동으로 만료됩니다."}</p>
        <h3>수량과 대여 시간</h3>
        <div className="policy-grid">
          <Numeric label="1회 대여 한도 (개)" min={1} max={asset?.units??100000} value={rule.max_quantity} change={max_quantity=>update({max_quantity})}/>
          {!scheduled&&<Numeric label="대여 시간 (분)" min={1} max={43200} value={rule.duration_minutes} change={duration_minutes=>update({duration_minutes})}/>}
        </div>
        {!scheduled&&<>
          <Toggle value={rule.review} change={review=>update({review,self_service:review?false:rule.self_service,
            conditions:{...controls,review_minutes:review?(controls.review_minutes||30):0}})}>담당자 승인 후 인계</Toggle>
          <Toggle value={!!rule.calendar} change={checked=>update({calendar:checked?{...exampleRules(limit),interval:5}:null,return_in_hours:false})}>운영 시간에만 대여</Toggle>
          {rule.calendar&&<Toggle value={rule.return_in_hours} change={return_in_hours=>update({return_in_hours})}>대여부터 반납까지 모두 운영 시간 안에만 허용</Toggle>}
        </>}
        {rule.calendar&&<CalendarEditor key={rule.mode} draft={rule.calendar} limit={limit} hoursOnly={!scheduled}
          update={patch=>update({calendar:{...(rule.calendar??exampleRules(limit)),...patch}})}/>}
        <h3>수령과 반납</h3>
        <Toggle value={rule.self_service} disabled={!!rule.review} change={self_service=>update({self_service})}>셀프 대여 허용</Toggle>
        <p>{rule.self_service?(scheduled?"예약한 시각에 신청자가 직접 수령을 확인합니다.":"접수 즉시 대여가 시작됩니다. 직원 인계가 필요한 연계 물품이 있으면 수령 기한을 적용합니다."):"담당자가 직접 물품을 인계합니다."}</p>
        <div className="policy-grid">
          <label>수령 장소<input maxLength={80} placeholder="예시 1층 안내 데스크" value={rule.pickup} onChange={e=>update({pickup:e.target.value})} required/></label>
          <label>반납 장소<input maxLength={80} placeholder="예시 1층 반납함" value={rule.return_place} onChange={e=>update({return_place:e.target.value})} required/></label>
          <Numeric label={"수령 기한 ("+(scheduled?"시작":rule.review?"승인":"신청")+" 후 몇 분)"} min={1} max={1440} value={rule.pickup_minutes} change={pickup_minutes=>update({pickup_minutes})}/>
        </div>
        {asset&&<>
          <h3>연계 물품</h3>
          {links.length>0?<><p>같은 방식으로 함께 빌릴 수 있는 물품을 30종까지 선택하세요. 신청자는 그중 하나를 고를 수 있습니다.</p>
            <div className="policy-links">{links.map(r=><Toggle key={r.id} value={rule.linked_ids.includes(r.id)}
              change={checked=>{
                const linked_ids=include(rule.linked_ids,r.id,checked);
                update(linked_ids.length?{linked_ids}:{linked_ids,link_required:false,link_per_unit:false});
              }}>{r.name} · {r.units}개{!r.enabled&&" · 접수 중지"}</Toggle>)}</div>
            {rule.linked_ids.length>0&&<>
              <Toggle value={rule.link_required} change={link_required=>update({link_required})}>연계 물품 선택 필수</Toggle>
              <Toggle value={rule.link_per_unit} change={link_per_unit=>update({link_per_unit})}>대여 수량만큼 연계 물품 배정</Toggle>
            </>}
          </>:<p>같은 사업장에 다른 물품을 등록하면 함께 대여할 물품을 지정할 수 있습니다.</p>}
        </>}
        <h3>세부 이용 조건</h3>
        <ConditionsEditor ctx={ctx} site={site} kind="item" rules={controls} instant={!scheduled} automatic={automatic}
          update={patch=>{
            const conditions={...controls,...patch};
            update({conditions,members_only:conditions.audience==="members"});
          }}/>
      </>}
    </section>}
  </Modal>;
}
