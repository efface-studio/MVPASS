"use client";

import { ExcelButton } from "./ExcelButton";
import { tenantDomain, tenantLink } from "@/lib/tenantAddress";
import { can } from "@/lib/features";
import { useState } from "react";
import { Check, ChevronDown, Copy, ExternalLink, Link2, Plus } from "lucide-react";
import { query, request, segment, textField, useResource } from "@/lib/api";
import { applicationKinds, type AssetKind, type ManagedAsset, type Portal } from "@/lib/applications";
import type { Context, Site } from "@/lib/types";
import { CatalogPhoto, PhotoChoice } from "./CatalogPhoto";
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

function PublicLink({value, slug, paused}: {value:string; slug?:string;paused?:boolean}) {
  const [copied,copy] = useState(false);
  const [fallback,show] = useState(false);
  const base = slug ? "https://" + slug + "." + tenantDomain : window.location.origin;
  const href = tenantLink(base+"/apply#"+value);
  return <>
    <p>{paused?"현재 새 신청을 받지 않습니다. 신청자가 저장한 내역 확인 주소는 유지됩니다.":"신청자는 공개된 항목에 신청할 수 있고, 접수하면 개인별 확인 주소를 받습니다."}</p>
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

export function PortalManager({ctx,close,initialSite}:ManagementProps & {initialSite?:string}) {
  const sites=enabledSites(ctx);
  const [site,choose] = useState(sites.find(s=>s.id===initialSite)?.id??sites[0]?.id??"");
  const [confirm,ask] = useState<"issue"|"close"|"kiosk"|"listing"|"pause">();
  const path = "/portals/"+segment(site);
  const link = useResource<Portal>(site ? path : null,ctx.revision);
  const [saved,set] = useState<Portal>();
  const portal = saved ?? link.data;
  const active = portal?.enabled;
  if(confirm==="pause"&&portal){
    const action=portal.paused?"신규 접수 재개":"신규 접수만 중지";
    return <Modal title={action} close={()=>ask(undefined)} save={action} onSave={async()=>{
      set(await request<Portal>(path+"/accepting","PUT",{enabled:!!portal.paused},ctx.session.csrf));
      ask(undefined);ctx.refresh(portal.paused?"기존 링크로 다시 신청을 받습니다.":"기존 내역 조회를 유지하고 새 신청을 중지했습니다.");
    }}>
      <strong>{sites.find(s=>s.id===site)?.name}</strong>
      <p>{portal.paused?"기존 링크에서 새 신청을 받습니다.":"기존 링크에서는 새로 신청할 수 없습니다. 기존 신청의 조회와 취소는 유지됩니다."}</p>
      <p>기관 홈 노출, 회원 로그인 후 신청, 키오스크 접수 설정은 유지됩니다.</p>
    </Modal>;
  }
  if (confirm==="listing" && portal) {
    const enabled=!portal.listed;
    const action=enabled?"공개":"숨기기";
    return <Modal title={"기관 홈에서 신청 링크 "+action} close={()=>ask(undefined)} save={action} onSave={async()=>{
      set(await request<Portal>(path+"/listing","PUT",{enabled},ctx.session.csrf));
      ask(undefined);ctx.refresh("기관 홈 공개 설정을 저장했습니다.");
    }}>
      <strong>{sites.find(s=>s.id===site)?.name}</strong>
      <p>{enabled?"기관 홈을 방문한 누구나 이 사업장의 신청 화면을 열 수 있습니다.":portal.paused?"기관 홈에서 링크를 숨깁니다. 신규 접수 중지 상태는 유지됩니다.":"기관 홈에서 링크를 숨깁니다. 이미 공유한 링크로는 계속 신청할 수 있습니다."}</p>
    </Modal>;
  }
  if (confirm==="kiosk" && portal) {
    const enabled=!portal.kiosk_enabled;
    const title="키오스크 접수 "+(enabled?"시작":"중지");
    return <Modal title={title} close={()=>ask(undefined)} save={enabled?"시작":"중지"} danger={!enabled} onSave={async()=>{
      set(await request<Portal>(path+"/kiosk","PUT",{enabled},ctx.session.csrf));
      ask(undefined);ctx.refresh("키오스크 접수 설정을 저장했습니다.");
    }}>
      <strong>{sites.find(s=>s.id===site)?.name}</strong>
      <p>{enabled?"이 사업장에 연결된 단말에서 현장 신청을 받습니다.":"현장 신청 접수를 중지합니다. 이미 접수된 신청은 그대로 남습니다."} 웹 신청 링크는 변경되지 않습니다.</p>
    </Modal>;
  }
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
      <p>{active ? "기존 신청 링크와 신청자가 저장한 확인 주소가 모두 만료됩니다. 기관 홈 공개도 해제됩니다. 기존 신청은 관리자가 계속 처리할 수 있습니다." :
        "링크를 받은 사람이 로그인 없이 이 사업장의 공개 항목에 신청할 수 있습니다. 행사 신청은 접수와 동시에 확정됩니다."}</p>
    </Modal>;
  }
  return <Modal title="접수 설정" inspector close={close}>
    <div className="inspector-section">
      <SiteChoice sites={sites} value={site} choose={id=>{choose(id);set(undefined);}}/>
    </div>
    {!portal ? <Loading shape="detail" error={link.error}/> : <>
      {can(ctx.session,"onsite") && <section className="inspector-section intake-setting">
        <h3>키오스크<Pill tone={portal.kiosk_enabled?"good":""}>{portal.kiosk_enabled?"접수 중":"중지"}</Pill></h3>
        <button className="btn" type="button" onClick={()=>ask("kiosk")}>키오스크 접수 {portal.kiosk_enabled?"중지":"시작"}</button>
      </section>}
      {can(ctx.session,"online") && <>
        <section className="inspector-section intake-setting">
          <h3>웹 신청 링크<Pill tone={portal.key&&!portal.paused?"good":""}>{portal.paused?"신규 접수 중지":portal.key?"접수 중":"중지"}</Pill></h3>
          {portal.key ? <PublicLink key={portal.key} paused={portal.paused} value={portal.key} slug={ctx.session.platform ? ctx.session.slug : undefined}/> : <>
            <p>온라인 신청을 받으려면 이 사업장 전용 링크를 발급하세요.</p>
            <button type="button" className="btn primary" onClick={()=>ask("issue")}>신청 링크 발급</button>
          </>}
        </section>
        {portal.key && <>
          <section className="inspector-section intake-setting">
            <h3>공개 링크 이용 범위</h3>
            <dl className="portal-access">
              <div><dt>기관 홈 노출</dt><dd>{portal.listed?"공개":"숨김"}</dd></div>
              <div><dt>신규 신청</dt><dd>{portal.paused?"중지":"가능"}</dd></div>
              <div><dt>기존 내역 조회</dt><dd>가능</dd></div>
            </dl>
            <div className="actions wrap">
              <button type="button" className="btn" onClick={()=>ask("pause")}>{portal.paused?"신규 접수 재개":"신규 접수만 중지"}</button>
              <button type="button" className="btn" onClick={()=>ask("listing")}>신청 링크 {portal.listed?"숨기기":"공개"}</button>
            </div>
          </section>
          <details className="inspector-section inspector-fold request-link-actions" key={portal.key}>
            <summary><Link2/>신청 링크 재발급 및 중지<ChevronDown/></summary>
            <p>재발급하거나 중지하면 기존 링크와 신청 내역 확인 주소가 만료됩니다. 접수된 신청은 그대로 남습니다.</p>
            <div className="actions wrap">
              <button type="button" className="btn" onClick={()=>ask("issue")}>링크 재발급</button>
              <button type="button" className="btn negative" onClick={()=>ask("close")}>신청 중지</button>
            </div>
          </details>
        </>}
      </>}
    </>}
  </Modal>;
}

function ResourceEditor({ctx,close,kind,asset}: ManagementProps & {kind:AssetKind; asset?:ManagedAsset}) {
  const sites = enabledSites(ctx);
  const [site,choose] = useState(asset?.site_id ?? sites[0]?.id ?? "");
  const center=kind==="room"&&can(ctx.session,"facility_visit");
  const noun = center ? "공간" : kind==="room" ? "장소" : "물품";
  const label = noun + (asset?" 수정":" 등록");
  return <Modal title={label} close={close} save={asset?"수정":"등록"} onSave={async data=>{
    const name = textField(data,"name"), units = Number(textField(data,"units"));
    if (!name) throw Error(noun+" 이름을 입력해 주세요.");
    if (!Number.isSafeInteger(units) || units<1 || units>100000) throw Error("1부터 100,000 사이의 숫자를 입력해 주세요.");
    await request("/resources"+(asset?"/"+segment(asset.id):""),asset?"PUT":"POST",
      {site_id:site,kind,name,units,enabled:data.has("enabled"),photo:textField(data,"photo")||null,
        ...(center?{center:{category:textField(data,"category"),max_hours:Number(textField(data,"max_hours")),program:textField(data,"program")||null}}:{})},ctx.session.csrf);
    close();ctx.refresh(label+"이 완료되었습니다.");
  }}>
    {asset ? <p>{asset.site_name}</p> : <SiteChoice sites={sites} value={site} choose={choose}/>}
    <label>{noun} 이름<input name="name" required maxLength={80} defaultValue={asset?.name} placeholder={kind==="room"?"회의실 A":"무선 마이크"}/></label>
    {center&&<>
      <label>공간 카테고리<input name="category" required maxLength={80} defaultValue={asset?.center?.category} placeholder="예시 · 동아리실"/></label>
      <label>실적 양식의 프로그램명 (선택)<input name="program" maxLength={80} defaultValue={asset?.center?.program} placeholder="비우면 공간 카테고리로 기록"/></label>
      <p>통합실적관리 파일의 기준정보에 있는 이름과 맞춰 주세요. 변경한 분류는 이후 이용부터 적용됩니다.</p>
      <label>1회 최대 이용시간 (시간)<input type="number" name="max_hours" required min={1} max={12} step={1} defaultValue={asset?.center?.max_hours??3}/></label>
      <p>평일 09~21시, 토요일 09~18시, 일요일 휴관입니다. 1시간 단위로 예약하며 공통 규정은 변경할 수 없습니다.</p>
    </>}
    <label>{center?"권장 수용인원 (명)":kind==="room"?"최대 인원 (명)":"보유 수량 (개)"}
      <input name="units" type="text" inputMode="numeric" required pattern="[1-9][0-9]{0,5}" defaultValue={asset?.units??1} maxLength={6}/>
    </label>
    <PhotoChoice value={asset?.photo}/>
    <label className="check"><input type="checkbox" name="enabled" defaultChecked={asset?.enabled??true}/>신청 받기</label>
    {center?<p>권장 인원은 안내용입니다. 이용 중이거나 예약이 남아 있으면 접수를 중지할 수 없습니다.</p>:asset && <p>진행 중인 신청이 있으면 정원이나 보유 수량을 줄일 수 없습니다. 접수를 중지해도 기존 신청은 처리할 수 있습니다.</p>}
  </Modal>;
}

const resourceChanges = {
  pause: ["접수 중지","새로운 신청만 중지합니다. 이미 접수된 신청은 계속 처리할 수 있습니다."],
  resume: ["접수 재개","이 항목이 신청서에 다시 표시됩니다."],
  archive: ["보관","목록과 신청서에서 숨깁니다. 기존 이용 내역은 유지되며 보관함에서 복구할 수 있습니다."],
  restore: ["복구","관리 목록으로 옮깁니다. 정보를 확인한 뒤 접수를 재개하세요."],
};
type InventoryChange = { asset:ManagedAsset; action:keyof typeof resourceChanges };

export function ResourceList({ctx,initialId,initialName}: {ctx:Context;initialId?:string;initialName?:string}) {
  const rows=useResource<ManagedAsset[]>("/resources"+query({site_id:ctx.site,include_archived:"true"}),ctx.revision,15000);
  const [editor,edit]=useState<{kind:AssetKind; asset?:ManagedAsset}>();
  const [change,confirm]=useState<InventoryChange>();
  const [focus,showOne]=useState(initialId);
  const [search,find]=useState(initialId?initialName??"":"");
  const [kind,select]=useState("");
  const [state,browse]=useState("current");
  const sites=enabledSites(ctx);
  const canEdit=ctx.session.role!=="auditor" && sites.length>0;
  const term=search.trim().toLocaleLowerCase();
  const filtered=(rows.data??[]).filter(row=>
    (!focus || row.id===focus) && row.archived===(state==="archived") && (!kind || row.kind===kind) &&
    (state!=="open" || row.enabled) && (state!=="paused" || !row.enabled) &&
    (row.name+" "+row.site_name).toLocaleLowerCase().includes(term)
  );
  const center=can(ctx.session,"facility_visit");
  const label=change&&center&&change.asset.kind==="room"?
    ({...resourceChanges,pause:["접수 중지","이 공간의 예약 및 현장 접수를 중지합니다."],
      archive:["삭제","공간을 예약과 현장 이용 목록에서 삭제합니다. 이용 기록과 실적은 유지되며 보관함에서 공간을 복구할 수 있습니다."]})[change.action]:
    change?resourceChanges[change.action]:undefined;
  return <section className="surface request-list">
    <div className="toolbar">
      <h2>{center?"공간·물품":"장소·물품"} <span>{filtered.length}</span></h2>
      <div className="export-actions compact-actions">
        <ExcelButton ctx={ctx} name="장소 및 물품" group="resources" rows={filtered}/>
        {canEdit&&can(ctx.session,"room")&&<button className="btn" onClick={()=>edit({kind:"room"})}><Plus/>{center?"공간 등록":"장소 등록"}</button>}
        {canEdit&&can(ctx.session,"item")&&<button className="btn" onClick={()=>edit({kind:"item"})}><Plus/>물품 등록</button>}
      </div>
      <div className="inventory-filters">
        <input type="search" aria-label="장소·물품 검색" placeholder="이름 또는 사업장 검색" value={search} onChange={e=>{showOne(undefined);find(e.target.value);}}/>
        <Picker label="장소·물품 종류" value={kind} onChange={select} options={[
          {value:"",label:"전체 종류"},...(can(ctx.session,"room")?[{value:"room",label:"장소"}]:[]),...(can(ctx.session,"item")?[{value:"item",label:"물품"}]:[])]}/>
        <Picker label="접수 상태" value={state} onChange={browse} options={[
          {value:"current",label:"전체 상태"},{value:"open",label:"접수 중"},{value:"paused",label:"접수 중지"},{value:"archived",label:"보관함"}]}/>
      </div>
    </div>
    {!rows.data ? <Loading error={rows.error}/> : !filtered.length ?
      <Empty>{state==="archived"?"해당하는 보관 항목이 없습니다.":rows.data.length?"조건에 맞는 장소나 물품이 없습니다.":"대관 장소나 대여할 물품을 등록하면 여기에서 관리할 수 있습니다."}</Empty> :
      <div className="table-scroll" role="region" tabIndex={0} aria-label="장소·물품 표"><table className="record-list">
        <thead><tr><th>이름</th><th>사업장</th><th>구분</th><th>{center?"권장 인원·수량":"정원·수량"}</th><th>현재 이용</th><th>상태</th>{canEdit && <th>관리</th>}</tr></thead>
        <tbody>{filtered.map(asset=>{
          const type=applicationKinds[asset.kind];
          const editable=sites.some(s=>s.id===asset.site_id);
          const toggle=asset.enabled?"pause":"resume";
          return <tr key={asset.id}>
            <td data-label="이름"><div className="asset-name"><CatalogPhoto photo={asset.photo} small/><strong>{asset.name}</strong></div></td>
            <td data-label="사업장">{asset.site_name}</td><td data-label="구분">{asset.center?<>{asset.center.category}<small>최대 {asset.center.max_hours}시간</small></>:type.object}</td>
            <td data-label={center?"권장 인원·수량":"정원·수량"}>{asset.units.toLocaleString()}{type.unit}</td><td data-label="현재 이용">{asset.in_use}{type.unit}
              {!!(asset.damaged||asset.missing)&&<small className="negative">점검 {asset.damaged??0}개 · 분실 {asset.missing??0}개</small>}
            </td>
            <td data-label="상태"><Pill tone={asset.enabled?"good":""}>{asset.archived?"보관":asset.enabled?"접수 중":"중지"}</Pill></td>
            {canEdit && <td data-label="관리"><div className="actions">
              {!editable ? "비활성 사업장" : asset.archived
              ? <button className="link" onClick={()=>confirm({asset,action:"restore"})}>복구</button> : <>
                <button className="link" onClick={()=>edit({kind:asset.kind,asset})}>수정</button>
                <button className="link" onClick={()=>confirm({asset,action:toggle})}>{resourceChanges[toggle][0]}</button>
                <button className="link request-more" onClick={()=>confirm({asset,action:"archive"})}>{asset.center?"삭제":"보관"}</button>
              </>}
            </div></td>}
          </tr>;
        })}</tbody>
      </table></div>}
    {editor && <ResourceEditor ctx={ctx} {...editor} close={()=>edit(undefined)}/>}
    {change && label && <Modal title={(change.asset.center?"공간 ":"장소·물품 ")+label[0]} save={label[0]} close={()=>confirm(undefined)} danger={change.action==="archive"}
      onSave={async()=>{
        await request("/resources/"+segment(change.asset.id)+"/status","PUT",{site_id:change.asset.site_id,action:change.action},ctx.session.csrf);
        if(change.action==="restore" || state==="open" || state==="paused") browse("current");
        confirm(undefined);ctx.refresh(label[0]+" 처리했습니다.");
      }}>
      <strong>{change.asset.site_name} · {change.asset.name}</strong><p>{label[1]}</p>
    </Modal>}
  </section>;
}
