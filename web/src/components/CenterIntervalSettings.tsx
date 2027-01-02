"use client";

import { useState } from "react";
import { query, request, useResource } from "@/lib/api";
import type { ManagedAsset } from "@/lib/applications";
import type { Operations } from "@/lib/servicePolicy";
import { enabledSites, SiteChoice, type ManagementProps } from "./ApplicationSettings";
import { Picker } from "./Picker";
import { Loading, Modal } from "./Shared";

type Minutes = Operations["interval"];
interface IntervalSettings {
  revision: number;
  site_revision: number;
  contract_revision: number;
  allowed: Minutes[];
  minutes: Minutes | null;
  inherited: Minutes;
  effective: Minutes;
}

export function CenterIntervalSettings({ctx, close}: ManagementProps) {
  const sites = enabledSites(ctx);
  const [site, chooseSite] = useState(sites[0]?.id ?? "");
  const [room, select] = useState("");
  const [draft, setDraft] = useState<string>();
  const assets = useResource<ManagedAsset[]>(site ? "/resources"+query({site_id:site}) : null, ctx.revision);
  const url = "/booking-rules/"+site+"/interval"+query({resource_id:room});
  const {data, error} = useResource<IntervalSettings>(site ? url : null, ctx.revision);
  const blocked = data?.minutes != null && !data.allowed.includes(data.minutes);
  const selected = draft ?? (blocked || !data?.minutes ? "" : String(data.minutes));
  const base = room ? "사업장" : "기관";
  const rooms = (assets.data ?? []).filter(asset => asset.kind==="room");
  const save = data && assets.data ? async () => {
    const minutes = selected ? data.allowed.find(n => String(n) === selected) : null;
    if (minutes === undefined) throw Error("허용된 시간 단위를 다시 선택해 주세요.");
    const {revision, site_revision, contract_revision} = data;
    await request(url,"PUT",{revision, site_revision, contract_revision, minutes},ctx.session.csrf);
    close();
    ctx.refresh("예약 시간 단위를 저장했습니다.");
  } : undefined;
  return <Modal title="예약 단위 설정" close={close} onSave={save}>
    <div className="policy-target">
      <SiteChoice sites={sites} value={site} choose={next=>{chooseSite(next);select("");setDraft(undefined);}}/>
      <label>적용 범위
        <Picker label="적용 범위" value={room} onChange={next=>{select(next);setDraft(undefined);}}
          options={[{value:"",label:"사업장 기본값"}, ...rooms.map(r=>({value:r.id,label:r.name}))]}/>
      </label>
    </div>
    {data && assets.data ? <section className="policy-editor">
      <label>예약 시간 단위
        <Picker label="예약 시간 단위" value={selected} onChange={setDraft} options={[
          {value:"", label:base+" 기본값 사용 · "+data.inherited+"분"},
          ...data.allowed.map(n=>({value:String(n),label:n+"분"})),
        ]}/>
      </label>
      {blocked && <p className="notice" role="status">기존 {data.minutes}분 설정이 허용 범위에서 빠져 현재 {data.effective}분으로 운영 중입니다. 저장하면 이전 설정을 대체합니다.</p>}
      <p aria-live="polite">저장 후 {selected || data.inherited}분 단위로 시작 시각과 이용 시간을 선택할 수 있습니다.</p>
      <small>{room ? "선택한 방에만 적용합니다." : "별도 설정이 없는 방에 적용합니다."} 이미 확정된 예약은 유지됩니다.</small>
    </section> : <Loading shape="form" error={error ?? assets.error}/>}
  </Modal>;
}
