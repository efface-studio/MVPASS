import type { Asset } from "@/lib/applications";
import type { Channel } from "@/lib/conditions";
import { estimate, quotaLabels, scopeNames, won } from "@/lib/conditions";

export function unavailable(asset:Asset,member:boolean,channel:Channel){
  const r=asset.conditions;
  if(asset.rental_closed||r?.channels&&!r.channels.includes(channel))return "현재 이 경로에서 신청을 받지 않습니다.";
  if((asset.rental?.members_only||r?.audience==="members")&&!member)return "본인 확인을 마친 회원만 신청할 수 있습니다.";
  if(member&&r?.audience==="guests")return "비회원 전용입니다. 비회원 신청을 이용해 주세요.";
  if(asset.rental?.available===0)return asset.rental.reason||"현재 수량이 모두 대여 중입니다.";
  return "";
}

export function ResourceNotice({asset,linked=false}:{asset:Asset;linked?:boolean}){
  const r=asset.conditions;
  if(!r)return null;
  const q=r.quota;
  const limits=Object.entries(quotaLabels).flatMap(([k,title])=>{
    const value=q?.[k as keyof typeof quotaLabels];
    return value?[title+" "+value]:[];
  });
  if(q?.no_overlap)limits.push("중복 이용 불가");
  if(q?.deny_overdue)limits.push("이용 기한 초과 시 신청 제한");
  if(q?.cooldown)limits.push("다음 이용까지 "+q.cooldown+"분 대기");
  return <>
    {!!r.reopen_delay&&<p>취소한 자리는 {r.reopen_delay}분 후에 다시 열려요.</p>}
    {!!r.rebook_delay&&<p>회원이 직접 취소하면 같은 시간대에 {r.rebook_delay}분 후부터 다시 신청할 수 있어요.</p>}
    {r.instructions&&<p className="form-notice">{asset.name} · {r.instructions}</p>}
    {r.group_restricted&&<p>등록한 소속에 따라 신청이 제한될 수 있습니다.</p>}
    {limits.length>0&&<p className="booking-guidance">{scopeNames[q?.scope??"resource"]} · {limits.join(" · ")}</p>}
    {r.token&&<div className="request-consent">
      <p className="policy-terms">{r.agreement}</p>
      <label className="check"><input type="checkbox" name={linked?"linked_agreement":"agreement"} value={r.token} required/>
        {asset.name} 이용 조건에 동의합니다. (필수)</label>
    </div>}
  </>;
}

export function FeeNotice({asset,quantity,extra,minutes}:{asset:Asset;quantity:number;extra?:Asset;minutes:number}){
  const rules=asset.conditions;
  const count=asset.rental?.link_per_unit?quantity:1;
  const a=estimate(rules,quantity,minutes);
  const b=estimate(extra?.conditions,count,minutes);
  const charged=[asset,extra].some(r=>r?.conditions?.cost.amount||r?.conditions?.cost.deposit);
  if(!charged||quantity<1)return null;
  return <aside className="booking-fee" aria-label="예상 비용">
    {[asset,...(extra?[extra]:[])].map(r=>{
      const c=r.conditions?.cost;
      if(!c?.amount&&!c?.deposit)return null;
      return <p key={r.id}>{r.name} · {c.per_unit?r.kind==="item"?"개당":"인당":"건당"} {c.per_minutes?c.per_minutes+"분마다 ":""}{won(c.amount??0)}
        {!!c.deposit&&" · 보증금 "+won(c.deposit)}</p>;
    })}
    <strong aria-live="polite">{minutes?"예상 이용료 "+won(a.base+b.base):"시간을 선택하면 예상 요금이 표시됩니다."}</strong>
    {a.deposit+b.deposit>0&&<p>별도 보증금 {won(a.deposit+b.deposit)}</p>}
    <small>현장 정산 기준입니다. 소속에 따른 감면은 접수 후 확인할 수 있습니다.</small>
  </aside>;
}
