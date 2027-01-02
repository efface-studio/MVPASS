import { Picker } from "./Picker";
import { useResource } from "@/lib/api";
import { intakeSource, type AssetKind } from "@/lib/applications";
import type { Channel, Conditions, Quota } from "@/lib/conditions";
import { quotaLabels, scopeNames } from "@/lib/conditions";
import { can } from "@/lib/features";
import type { FormDefinition } from "@/lib/forms";
import type { Context } from "@/lib/types";
import { Numeric, Section, Toggle, include } from "./PolicyControls";

export function GroupList({label,groups,change}:{label:string;groups?:string[];change:(value:string[])=>void}){
  return <label>{label}<input defaultValue={(groups??[]).join(", ")} maxLength={1944} placeholder="예시 정기 회원, 동아리"
    onChange={e=>change(Array.from(new Set(e.target.value.split(/[,，]/).map(v=>v.trim()).filter(Boolean))))}/>
    <small>사용자 관리에 등록한 소속과 정확히 일치해야 합니다. 쉼표로 나누어 최대 24개까지 입력하세요.</small></label>;
}

function MemberLimits({quota,change}:{quota:Quota;change:(patch:Quota)=>void}){
  return <>
    <label>회원별 한도 계산 범위
      <Picker label="회원별 한도 계산 범위" value={quota.scope??"resource"}
        onChange={value=>change({scope:value==="kind"?"kind":value==="site"?"site":"resource"})}
        options={Object.entries(scopeNames).map(([value,label])=>({value,label}))}/>
    </label>
    <p>0은 제한 없음입니다. 이용 시작일을 기준으로 월요일부터 한 주를 계산합니다. 승인 대기, 확정, 이용 중인 건은 진행 중으로 셉니다.</p>
    <div className="policy-grid">
      {(Object.keys(quotaLabels) as (keyof typeof quotaLabels)[]).map(k=>
        <Numeric key={k} label={quotaLabels[k]} value={quota[k]} change={v=>change({[k]:v})}/>)}
      <Numeric label="이용 종료 후 대기 (분)" max={525600} value={quota.cooldown} change={cooldown=>change({cooldown})}/>
    </div>
    <Toggle value={quota.no_overlap} change={no_overlap=>change({no_overlap})}>같은 회원의 시간 중복 신청 제한</Toggle>
    <Toggle value={quota.deny_overdue} change={deny_overdue=>change({deny_overdue})}>사업장 내 미반납·종료 지연이 있으면 신청 제한</Toggle>
  </>;
}

interface Props {
  ctx:Context;site:string;kind:AssetKind;rules:Conditions;update:(patch:Conditions)=>void;
}
const routes:Channel[]=["public","member","kiosk","admin"];
const audienceNames={everyone:"모두",members:"확인된 회원",guests:"비회원"};
export function PolicyAudience({ctx,site,kind,rules:r,update}:Props){
  const membership=can(ctx.session,"member");
  const channels=r.channels??routes;
  const criteria=r.criteria??[];
  const audience=r.audience??"everyone";
  const form=useResource<FormDefinition>(can(ctx.session,"forms")?"/forms/"+site+"/"+kind:null,ctx.revision);
  const options=(form.data?.fields??[]).filter(f=>f.required&&f.visible&&f.kind==="select");
  const quota=r.quota??{};
  return <>
    <Section title="신청 경로와 이용 대상" status={audienceNames[audience]+" · "+channels.length+"개 경로"}>
      <div className="policy-grid">{routes.map(channel=>
        <Toggle key={channel} value={channels.includes(channel)} change={checked=>update({channels:include(channels,channel,checked)})}>{intakeSource[channel]}</Toggle>)}
      </div>
      <p>기관에서 사용하는 기능과 사업장 신청 설정 안에서만 허용됩니다. 회원 전용이면 공개 링크에서 신청할 수 없습니다.</p>
      <label>이용 대상<Picker label="이용 대상" value={audience} onChange={next=>{
        const value=next==="guests"?"guests":next==="members"?"members":"everyone";
        const patch:Conditions={audience:value};
        if(value!=="members")Object.assign(patch,{quota:{},groups:[],require_valid_until_end:false});
        if(value==="guests"){
          patch.cost={...r.cost,groups:[],discount:0};
          patch.rebook_delay=0;
        }
        update(patch);
      }} options={[{value:"everyone",label:"회원과 비회원 모두"},{value:"members",label:"본인 확인을 마친 회원만",disabled:!membership},
        {value:"guests",label:"비회원만"}]}/></label>
      {audience==="members"&&<>
        <GroupList label="신청 가능한 소속 (비우면 전체 회원)" groups={r.groups} change={groups=>update({groups})}/>
        <Toggle value={r.require_valid_until_end} change={require_valid_until_end=>update({require_valid_until_end})}>이용 종료 시각까지 회원 자격 유지 필수</Toggle>
        <p>회원 전용을 해제하면 소속 제한과 회원별 한도도 해제됩니다.</p>
      </>}
      <h3>신청서 답변으로 대상 제한</h3>
      {options.length?<p>허용할 답변을 선택하세요. 선택하지 않은 문항은 제한하지 않습니다. 최대 6개 문항의 조건을 모두 충족해야 합니다.</p>:
        <p>수집 항목 설정에서 필수 선택 목록을 만들면 연령대나 거주지 등 답변에 따라 신청을 제한할 수 있습니다.</p>}
      {form.error&&<p className="notice error">{form.error}</p>}
      {options.map(f=>{
        const allowed=criteria.find(c=>c.key===f.key)?.allowed??[];
        return <fieldset className="policy-options" key={f.key}><legend>{f.label}</legend>
          <div className="policy-grid">{f.options.map(option=><Toggle key={option}
            value={allowed.includes(option)} disabled={!allowed.length&&criteria.length>=6} change={checked=>{
              const next=include(allowed,option,checked);
              const other=criteria.filter(c=>c.key!==f.key);
              update({criteria:next.length?[...other,{key:f.key,allowed:next}]:other});
            }}>{option}</Toggle>)}</div>
        </fieldset>;
      })}
      {criteria.length>0&&<button className="link" type="button" onClick={()=>update({criteria:[]})}>답변 제한 모두 해제</button>}
    </Section>
    <Section title="회원별 이용 한도" status={audience==="members"?scopeNames[quota.scope??"resource"]:"회원 전용 설정 필요"}>
      {audience==="members"?<MemberLimits quota={quota} change={patch=>update({quota:{...quota,...patch}})}/>:
        <p>신청 경로와 이용 대상에서 회원 전용으로 변경하면 횟수, 시간, 인원·수량 및 중복 이용을 제한할 수 있습니다.</p>}
    </Section>
  </>;
}
