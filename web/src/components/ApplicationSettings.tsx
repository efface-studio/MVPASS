"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink, Plus } from "lucide-react";
import { query, request, segment, textField, useResource } from "@/lib/api";
import { applicationKinds, type AssetKind, type ManagedAsset, type Portal } from "@/lib/applications";
import type { Context, Site } from "@/lib/types";
import { Picker } from "./Picker";
import { Empty, Loading, Modal, Pill } from "./Shared";

export interface ManagementProps {
  ctx: Context;
  close: () => void;
}

export function enabledSites(ctx: Context) {
  return ctx.sites.filter(site => site.enabled && (!ctx.site || site.id===ctx.site));
}

export function SiteChoice({sites,value,choose}: {sites:Site[]; value:string; choose:(id:string)=>void}) {
  return <label>사업장
    <Picker label="신청 사업장" name="site_id" value={value} required onChange={choose}
      options={sites.map(site=>({value:site.id,label:site.name}))}/>
  </label>;
}

function PublicLink({value}: {value:string}) {
  const [copied,copy] = useState(false);
  const [fallback,show] = useState(false);
  const href = window.location.origin+"/apply#"+value;
  return <>
    <p>이 링크에서는 사업장과 신청 가능한 장소·물품만 볼 수 있습니다. 신청자마다 본인 확인용 주소를 따로 발급합니다.</p>
    <div className="actions wrap">
      <button type="button" className="btn primary" onClick={async()=>{
        try { await navigator.clipboard.writeText(href); copy(true); show(false); }
        catch { show(true); }
      }}>{copied ? <><Check/>복사했습니다</> : <><Copy/>신청 링크 복사</>}</button>
      <a className="btn" href={href} target="_blank" rel="noopener noreferrer">신청 화면 열기<ExternalLink/></a>
    </div>
    {fallback && <label>주소를 선택해 복사하세요<textarea aria-label="신청 주소" rows={4} readOnly onFocus={e=>e.currentTarget.select()} value={href}/></label>}
  </>;
}

export function PortalManager({ctx,close}:ManagementProps) {
  const sites=enabledSites(ctx);
  const [site,choose] = useState(sites[0]?.id??"");
  const [confirm,ask] = useState<"issue"|"close">();
  const path = "/portals/"+segment(site);
  const link = useResource<Portal>(site ? path : null,ctx.revision);
  const [saved,set] = useState<Portal>();
  const portal = saved ?? link.data;
  const active = portal?.enabled;
  if (confirm) {
    const issue = confirm==="issue";
    const name = sites.find(s=>s.id===site)?.name;
    const action = issue ? (active?"재발급":"발급") : "중지";
    return <Modal key={action} title={"신청 링크 "+action} close={()=>ask(undefined)} save={action} danger={!!active}
      onSave={async()=>{
        set(await request<Portal>(path,"PUT",{enabled:issue},ctx.session.csrf));
        ask(undefined);
        ctx.refresh("신청 링크를 "+action+"했습니다.");
      }}>
      <strong>{name}</strong>
      <p>{active ? "기존 신청 링크와 신청자가 저장한 확인 주소가 모두 만료됩니다. 이미 접수된 신청은 관리자가 계속 처리할 수 있습니다." :
        "링크를 받은 사람이 로그인 없이 장소 대관, 외부 방문, 물품 대여를 신청할 수 있습니다. 접수 후 관리자가 승인해야 이용할 수 있습니다."}</p>
    </Modal>;
  }
  return <Modal title="사업장 신청 링크" close={close}>
    <SiteChoice sites={sites} value={site} choose={id=>{choose(id);set(undefined);}}/>
    {!portal ? <Loading error={link.error}/> : portal.key ? <>
      <PublicLink key={portal.key} value={portal.key}/>
      <div className="actions wrap request-link-actions">
        <button type="button" className="link" onClick={()=>ask("issue")}>링크 재발급</button>
        <button type="button" className="link negative" onClick={()=>ask("close")}>신청 중지</button>
      </div>
    </> : <>
      <p>외부 신청을 받으려면 사업장 전용 링크를 발급하세요. 장소와 물품은 ‘장소·물품 관리’에 등록해야 신청할 수 있습니다.</p>
      <button type="button" className="btn primary" onClick={()=>ask("issue")}>신청 링크 발급</button>
    </>}
  </Modal>;
}

function ResourceEditor({ctx,close,kind,asset}: ManagementProps & {kind:AssetKind; asset?:ManagedAsset}) {
  const sites = enabledSites(ctx);
  const [site,choose] = useState(asset?.site_id ?? sites[0]?.id ?? "");
  const noun = kind==="room" ? "장소" : "물품";
  const label = noun + (asset?" 수정":" 등록");
  return <Modal title={label} close={close} save={asset?"수정":"등록"} onSave={async data=>{
    const name = textField(data,"name"), units = Number(textField(data,"units"));
    if (!name) throw Error(noun+" 이름을 입력해 주세요.");
    if (!Number.isSafeInteger(units) || units<1 || units>100000) throw Error("1부터 100,000 사이의 숫자를 입력해 주세요.");
    await request("/resources"+(asset?"/"+segment(asset.id):""),asset?"PUT":"POST",
      {site_id:site,kind,name,units,enabled:data.has("enabled")},ctx.session.csrf);
    close();ctx.refresh(label+"이 완료되었습니다.");
  }}>
    {asset ? <p>{asset.site_name}</p> : <SiteChoice sites={sites} value={site} choose={choose}/>}
    <label>{noun} 이름<input name="name" required maxLength={80} defaultValue={asset?.name} placeholder={kind==="room"?"회의실 A":"무선 마이크"}/></label>
    <label>{kind==="room"?"최대 인원 (명)":"보유 수량 (개)"}
      <input name="units" type="text" inputMode="numeric" required pattern="[1-9][0-9]{0,5}" defaultValue={asset?.units??1} maxLength={6}/>
    </label>
    <label className="check"><input type="checkbox" name="enabled" defaultChecked={asset?.enabled??true}/>신청 받기</label>
    {asset && <p>진행 중인 신청이 있으면 인원이나 수량을 줄이거나 신청을 중지할 수 없습니다.</p>}
  </Modal>;
}

export function ResourceList({ctx}: {ctx:Context}) {
  const rows = useResource<ManagedAsset[]>("/resources"+query({site_id:ctx.site}),ctx.revision,15000);
  const [editor,edit] = useState<{kind:AssetKind; asset?:ManagedAsset}>();
  const sites=enabledSites(ctx);
  const canEdit=ctx.session.role!=="auditor" && sites.length>0;
  return <section className="surface request-list">
    <div className="toolbar">
      <h2>장소·물품 <span>{rows.data?.length ?? 0}</span></h2>
      {canEdit && <div className="actions">
        <button className="btn" onClick={()=>edit({kind:"room"})}><Plus/>장소 등록</button>
        <button className="btn" onClick={()=>edit({kind:"item"})}><Plus/>물품 등록</button>
      </div>}
    </div>
    {!rows.data ? <Loading error={rows.error}/> : !rows.data.length ? <Empty>대관 장소나 대여할 물품을 등록하면 여기에서 관리할 수 있습니다.</Empty> :
      <div className="table-scroll" role="region" tabIndex={0} aria-label="장소·물품 표"><table>
        <thead><tr><th>이름</th><th>사업장</th><th>구분</th><th>정원·수량</th><th>현재 이용</th><th>상태</th>{canEdit && <th>관리</th>}</tr></thead>
        <tbody>{rows.data.map(row=>{
          const type=applicationKinds[row.kind];
          return <tr key={row.id}>
            <td><strong>{row.name}</strong></td><td>{row.site_name}</td><td>{type.object}</td>
            <td>{row.units.toLocaleString()}{type.unit}</td><td>{row.in_use}{type.unit}</td>
            <td><Pill tone={row.enabled?"good":""}>{row.enabled?"접수 중":"중지"}</Pill></td>
            {canEdit && <td><button className="link" disabled={!sites.some(s=>s.id===row.site_id)} onClick={()=>edit({kind:row.kind,asset:row})}>수정</button></td>}
          </tr>;
        })}</tbody>
      </table></div>}
    {editor && <ResourceEditor ctx={ctx} {...editor} close={()=>edit(undefined)}/>}
  </section>;
}
