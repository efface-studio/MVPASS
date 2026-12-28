import { useState } from "react";
import { localDate, query, request, useResource } from "@/lib/api";
import type { Application, ReturnPart } from "@/lib/applications";
import type { Context, Page } from "@/lib/types";
import { ExcelButton } from "./ExcelButton";
import { Modal, Loading, Empty, Pager } from "./Shared";

type Props={ctx:Context;close:()=>void};
type Counts={normal:number;damaged:number;missing:number};
const total=(counts:Counts)=>counts.normal+counts.damaged+counts.missing;
const zero:Counts={normal:0,damaged:0,missing:0};
const loss=(state?:Counts)=>state?state.damaged+state.missing:0;
export const held=(row:Application)=>loss(row.returns?.main)+loss(row.returns?.linked);

function ItemEditor({label,part,restore,value,update}:{
  label:string;part:ReturnPart;restore:boolean;value:Counts;update:(qty:Counts)=>void;
}){
  const limit=restore?loss(part):part.remaining;
  if(!limit)return null;
  const inputs=([
    ["normal","정상 반납",restore?0:limit],
    ["damaged",restore?"수리 완료":"파손·점검",restore?part.damaged:limit],
    ["missing",restore?"회수":"분실",restore?part.missing:limit],
  ] as const).filter(([, ,max])=>max>0);
  const remaining=limit-total(value);
  return <fieldset className="return-quantity">
    <legend>{label}</legend>
    <p>{restore?"점검 "+part.damaged+"개 · 분실 "+part.missing+"개":"미반납 "+part.remaining+"개"}</p>
    <div>{inputs.map(([key,title,max])=><label key={key}>{title}
      <input inputMode="numeric" type="number" min={0} max={max} step={1} placeholder="0"
        value={value[key]||""} onChange={e=>update({...value,[key]:Number(e.target.value)})}/>
    </label>)}</div>
    <small role="status" className={remaining<0?"negative":""}>{remaining<0?"수량이 "+(-remaining)+"개 초과됐어요.":
      restore?"처리 후 점검·분실 "+remaining+"개":"처리 후 미반납 "+remaining+"개"}</small>
  </fieldset>;
}

export function ReturnDialog({ctx,row,close,restore=false}:Props&{row:Application;restore?:boolean}){
  const [split,choose]=useState(false);
  const [main,edit]=useState(zero);
  const [linked,companion]=useState(zero);
  const details=row.returns;
  const title=restore?"수리·회수 처리":"반납 처리";
  const perItem=restore||split;
  function valid(item:Counts,part?:ReturnPart){
    if(!part)return !total(item);
    return restore?item.missing<=part.missing&&item.damaged<=part.damaged:total(item)<=part.remaining;
  }
  return <Modal title={title} close={close} save={title} onSave={async()=>{
    if(!details||!row.version)throw Error("대여 내역을 다시 불러와 주세요.");
    if(perItem){
      if(!total(main)&&!total(linked))throw Error("처리할 수량을 입력해 주세요.");
      if(!valid(main,details.main)||!valid(linked,details.linked))throw Error("품목별 남은 수량을 확인해 주세요.");
    }
    const response=await request<{state:string}>("/applications/"+row.site_id+"/"+row.id+"/returns","POST",{
      version:row.version,restore,
      main:perItem?main:{normal:details.main.remaining},
      linked:perItem?linked:{normal:details.linked?.remaining??0},
    },ctx.session.csrf);
    close();
    ctx.refresh(restore?"수리·회수 수량을 반영했습니다.":response.state==="in_use"?"일부 수량을 처리했습니다. 남은 수량은 대여 중입니다.":"반납 처리를 마쳤습니다.");
  }}>
    <p>{[row.site_name,row.name,localDate(row.started_at??row.starts).replace("T"," ")+" 대여"].filter(Boolean).join(" · ")}</p>
    {!restore&&<div className="return-mode" role="group" aria-label="반납 방식">
      <button type="button" aria-pressed={!split} onClick={()=>choose(false)}>모두 정상 반납</button>
      <button type="button" aria-pressed={split} onClick={()=>choose(true)}>수량·상태별 반납</button>
    </div>}
    {details&&(perItem?<><ItemEditor label={row.resource_name??"대여 물품"} part={details.main}
      restore={restore} value={main} update={edit}/>
      {details.linked&&<ItemEditor label={row.rental?.linked_name??"연계 물품"} part={details.linked}
        restore={restore} value={linked} update={companion}/>}</>:<>
      <dl className="return-all">
        {details.main.remaining>0&&<div><dt>{row.resource_name}</dt><dd>{details.main.remaining}개</dd></div>}
        {details.linked&&details.linked.remaining>0&&<div><dt>{row.rental?.linked_name}</dt><dd>{details.linked.remaining}개</dd></div>}
      </dl>
      <p>위 물품을 모두 돌려받았는지 확인해 주세요.</p>
    </>)}
    <small>{restore?"수리가 끝났거나 실제로 회수해 다시 쓸 수 있는 수량만 입력하세요.":
      "점검·분실 물품은 수리·회수 처리할 때까지 대여할 수 없습니다."} 정리 시간이 설정된 물품은 그 시간이 지나야 다시 빌릴 수 있습니다.</small>
  </Modal>;
}

type Movement=Counts & {
  site_name:string;application_id:string;item:string;companion:boolean;revision:number;
  changed_at:number;ready_at:number;operation:"return"|"self"|"restore";starts:number;
};
const date=(s:number)=>localDate(s).replace("T"," ");
function details(move:Movement){
  const restore=move.operation==="restore";
  return [
    move.normal>0&&"정상 "+move.normal+"개",
    move.damaged>0&&(restore?"수리 완료 ":"점검 ")+move.damaged+"개",
    move.missing>0&&(restore?"회수 ":"분실 ")+move.missing+"개",
  ].filter(Boolean).join(" · ");
}

export function ReturnHistory({ctx,close,resource}:Props&{resource?:string}){
  const [page,turn]=useState(0);
  const filters={site_id:ctx.site,resource_id:resource};
  const size=20;
  const {data,error}=useResource<Page<Movement>>("/rental-movements"+query({...filters,offset:page*size,limit:size}),ctx.revision);
  return <Modal title="반납 이력" close={close} inspector>
    <div className="actions wrap">
      <span>{resource?"선택한 물품":"전체 물품"}{data&&" · "+data.total.toLocaleString()+"건"}</span>
      <ExcelButton ctx={ctx} path={"/rental-movements"+query({...filters,excel:"true"})} name="물품 반납 이력"/>
    </div>
    {!data?<Loading error={error}/>:!data.items.length?<Empty>처리한 반납 이력이 없습니다.</Empty>:
      <ol className="return-log">{data.items.map(move=><li key={[move.application_id,move.revision,move.companion].join("/")}>
        <small>{date(move.changed_at)} · {move.site_name}</small>
        <strong>{move.item}{move.companion&&" (연계)"}</strong>
        <div>{move.operation==="self"?"직접 반납":move.operation==="restore"?"재고 복구":"담당자 반납"} · {details(move)}</div>
        <small>대여 시작 {date(move.starts)}{move.ready_at>move.changed_at&&(move.normal>0||move.operation==="restore")&&" · 정리 완료 "+date(move.ready_at)}</small>
      </li>)}</ol>}
    {data&&<Pager total={data.total} page={page} size={size} set={turn}/>}
  </Modal>;
}
