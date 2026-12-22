"use client";

import { useState } from "react";
import { query, request, textField, useResource } from "@/lib/api";
import type { ManagedAsset } from "@/lib/applications";
import { can } from "@/lib/features";
import type { Policy } from "@/lib/rentals";
import { enabledSites, SiteChoice, type ManagementProps } from "./ApplicationSettings";
import { Picker } from "./Picker";
import { Modal, Loading } from "./Shared";

function RulesForm({policy,asset,items,membership}:{policy:Policy;asset:ManagedAsset;items:ManagedAsset[];membership:boolean}) {
  const rule=policy.settings;
  const [active,enable]=useState(!!rule);
  const [self,toggle]=useState(!!rule?.self_service);
  const links=items.filter(r=>r.id!==asset.id);
  return <section className="policy-editor">
    <label className="check"><input type="checkbox" name="instant" checked={active} onChange={e=>enable(e.target.checked)}/>즉시 대여와 수령 기한 적용</label>
    {!active?<p>시작·종료 일시를 신청자가 선택하고 담당자가 승인합니다. 이미 신청한 건은 접수 당시의 조건을 따릅니다.</p>:<>
      <p>신청 즉시 수량을 확보합니다. 수령 기한이 지나면 자동으로 만료되며, 실제로 물품을 인계한 시점부터 대여 시간이 시작됩니다.</p>
      <h3>수량과 대여 시간</h3>
      <div className="policy-grid">
        <label>1회 대여 한도 (개)<input name="max_quantity" type="number" min={1} max={Math.min(99,asset.units)} required inputMode="numeric" defaultValue={rule?.max_quantity??1}/></label>
        <label>대여 시간 (분)<input name="duration_minutes" type="number" min={1} max={1440} required inputMode="numeric" defaultValue={rule?.duration_minutes??60}/></label>
      </div>
      <p>보유 {asset.units}개 · 한 번에 최대 {Math.min(99,asset.units)}개 · 최장 1,440분</p>
      <label className="check"><input name="members_only" type="checkbox" defaultChecked={rule?.members_only} disabled={!membership}/>본인 확인을 마친 회원만 신청</label>
      {!membership&&<p>회원 전용 대여는 기관의 회원 가입·로그인 기능이 필요합니다.</p>}
      <h3>수령과 반납</h3>
      <label className="check"><input name="self_service" type="checkbox" checked={self} onChange={e=>toggle(e.target.checked)}/>셀프 대여 허용</label>
      <p>{self?"접수 즉시 대여가 시작됩니다. 직원 인계가 필요한 물품을 함께 빌리면 수령 기한이 적용됩니다.":"신청 후 담당자가 물품을 인계하면 대여가 시작됩니다."}</p>
      <div className="policy-grid">
        <label>수령 장소<input name="pickup" maxLength={80} placeholder="예시 1층 안내 데스크" defaultValue={rule?.pickup??""} required/></label>
        <label>반납 장소<input name="return_place" maxLength={80} placeholder="예시 1층 반납함" defaultValue={rule?.return_place??""} required/></label>
        <label>수령 기한 (신청 후 몇 분)<input name="pickup_minutes" type="number" min={1} max={1440} required inputMode="numeric" defaultValue={rule?.pickup_minutes??10}/></label>
      </div>
      <h3>연계 물품</h3>
      {links.length>0?<><p>함께 빌릴 수 있는 물품을 최대 30종까지 선택하세요. 신청자는 그중 하나를 1개까지 추가할 수 있습니다.</p>
        <div className="policy-links">{links.map(r=><label key={r.id} className="check">
          <input type="checkbox" name="linked_ids" value={r.id} defaultChecked={rule?.linked_ids.includes(r.id)}/>
          {r.name} · {r.units}개{!r.enabled&&" · 접수 중지"}
        </label>)}</div>
      </>:<p>같은 사업장에 다른 물품을 등록하면 함께 대여할 물품을 지정할 수 있습니다.</p>}
    </>}
  </section>;
}

export function RentalSettings({ctx,close}:ManagementProps) {
  const sites=enabledSites(ctx);
  const [site,choose]=useState(sites[0]?.id??"");
  const [item,select]=useState("");
  const assets=useResource<ManagedAsset[]>("/resources"+query({site_id:site}),ctx.revision);
  const items=(assets.data??[]).filter(r=>r.kind==="item");
  const asset=items.find(r=>r.id===item)??items[0];
  const path=asset?"/rental-rules/"+site+"/"+asset.id:null;
  const {data,error}=useResource<Policy>(path,ctx.revision);
  const membership=can(ctx.session,"member");
  return <Modal title="물품별 대여·수령 설정" close={close} onSave={data&&path?async form=>{
    const linked_ids=form.getAll("linked_ids").map(String);
    if(linked_ids.length>30)throw Error("연계 물품은 30종까지 선택하세요.");
    if(!membership&&data.settings?.members_only)throw Error("회원 전용 조건은 회원 기능을 다시 연결한 후 변경하세요.");
    const settings=form.has("instant")?{
      max_quantity:Number(form.get("max_quantity")),duration_minutes:Number(form.get("duration_minutes")),
      pickup_minutes:Number(form.get("pickup_minutes")),pickup:textField(form,"pickup"),return_place:textField(form,"return_place"),
      members_only:form.has("members_only"),self_service:form.has("self_service"),linked_ids,
    }:null;
    if(settings&&(!settings.pickup||!settings.return_place))throw Error("수령 장소와 반납 장소를 입력하세요.");
    await request(path,"PUT",{settings,revision:data.revision},ctx.session.csrf);
    close();ctx.refresh("물품 대여 조건을 저장했습니다.");
  }:undefined}>
    <div className="policy-target">
      <SiteChoice sites={sites} value={site} choose={s=>{choose(s);select("");}}/>
      {asset&&<label>물품 선택<Picker label="물품 선택" value={asset.id} onChange={select}
        options={items.map(r=>({value:r.id,label:r.name+" · 보유 "+r.units+"개"}))}/></label>}
    </div>
    {!assets.data?<Loading error={assets.error}/>:!asset?<p>장소·물품 관리에서 이 사업장에 물품을 먼저 등록하세요.</p>:
      data?<RulesForm key={asset.id} policy={data} asset={asset} items={items} membership={membership}/>:<Loading error={error}/>}
  </Modal>;
}
