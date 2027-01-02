import type { AssetKind } from "@/lib/applications";
import type { Conditions, Cost } from "@/lib/conditions";
import { won } from "@/lib/conditions";
import { can } from "@/lib/features";
import type { Context } from "@/lib/types";
import { GroupList, PolicyAudience } from "./PolicyAudience";
import { Numeric, Section, Toggle } from "./PolicyControls";
import { RoomCapacity } from "./RoomCapacity";

interface Props {
  ctx:Context;site:string;kind:AssetKind;rules:Conditions;instant?:boolean;automatic:boolean;
  units?:number;
  update:(patch:Conditions)=>void;
}

function FeeEditor({cost,member,change}:{cost:Cost;member:boolean;change:(patch:Cost)=>void}){
  return <Section title="예상 요금과 보증금" status={cost.amount?won(cost.amount):cost.deposit?"보증금만 적용":"무료"}>
    <p>신청서와 접수 내역에서 예상 금액을 안내합니다. 결제와 보증금 반환은 기관에서 별도로 처리합니다.</p>
    <div className="policy-grid">
      <Numeric label="이용 요금 (원)" value={cost.amount} max={100000000} change={amount=>change({amount})}/>
      <Numeric label="요금 단위 (분)" value={cost.per_minutes} max={1440} change={per_minutes=>change({per_minutes})}/>
      <Numeric label="보증금 (원)" value={cost.deposit} max={100000000} change={deposit=>change({deposit})}/>
      {member&&<Numeric label="소속별 감면율 (%)" value={cost.discount} max={100} change={discount=>change(discount?{discount}:{discount,groups:[]})}/>}
    </div>
    <p>요금 단위가 0이면 건당 적용합니다. 5분 이상으로 설정하면 단위에 못 미치는 시간도 한 단위로 계산합니다.</p>
    <Toggle value={cost.per_unit} change={per_unit=>change({per_unit})}>이용 요금과 보증금을 인원·수량만큼 계산</Toggle>
    {member&&!!cost.discount&&<GroupList label="감면 대상 소속" groups={cost.groups} change={groups=>change({groups})}/>}
  </Section>;
}

export function ConditionsEditor({ctx,site,kind,rules:r,instant=false,automatic,update,units}:Props){
  const room=kind==="room";
  const unit=room?"인원":"수량";
  const advisory=room&&r.capacity_mode==="advisory";
  const needsReview=advisory&&r.review_excess;
  return <>
    <PolicyAudience ctx={ctx} site={site} kind={kind} rules={r} update={update}/>
    <Section title={unit+"과 전후 준비 시간"} status={room?((advisory?"권장":"정원")+" · "+(r.shared?"여러 팀":"한 팀")):"예비 "+(r.reserve??0)+"개"}>
      {room&&<RoomCapacity conditions={r} units={units} update={update} automatic={automatic}/>}
      <div className="policy-grid">
        <Numeric label={"최소 "+unit} min={1} value={r.minimum??1} change={minimum=>update({minimum})}/>
        {room&&<Numeric label="1회 최대 인원" value={r.maximum} change={maximum=>update({maximum})}/>}
        <Numeric label={unit+" 증가 단위"} min={1} value={r.step??1} change={step=>update({step})}/>
        {(!advisory||!!r.capacity_ceiling||!!r.reserve)&&<Numeric label={"예비 "+(room?"자리":"수량")} value={r.reserve} change={reserve=>update({reserve})}/>}
        <Numeric label="이용 전 준비 (분)" max={1440} value={r.before} change={before=>update({before})}/>
        <Numeric label="이용 후 정리·점검 (분)" max={1440} value={r.after} change={after=>update({after})}/>
      </div>
      <p>{room&&"1회 최대 인원에 0을 입력하면 신청별로 인원을 제한하지 않습니다. "}준비·정리 시간에는 같은 {room?"자리":"물품"}를 다시 배정하지 않습니다.</p>
      {room&&<Toggle value={r.shared} change={shared=>update({shared})}>같은 시간에 여러 팀 이용 허용</Toggle>}
    </Section>
    <Section title={room?"승인과 입·퇴실":"승인과 수령·반납"} status={automatic?(needsReview?"권장 초과 시 승인":"즉시 확정"):"담당자 승인"}>
      {(!automatic||needsReview)&&<>
        <Toggle value={r.hold_pending} change={hold_pending=>update({hold_pending})}>승인 대기 중에도 {room?"자리":"수량"} 확보</Toggle>
        <Numeric label="승인 대기 기한 (분)" min={instant?1:0} max={525600} value={r.review_minutes} change={review_minutes=>update({review_minutes})}/>
        <p>{instant?"승인 후 수령 기한을 계산합니다.":"0이면 승인 대기 기한을 별도로 두지 않습니다."}</p>
      </>}
      {!instant&&<div className="policy-grid">
        <Numeric label={(room?"입실":"수령")+" 가능 (시작 몇 분 전)"} max={1440} value={r.arrive_before} change={arrive_before=>update({arrive_before})}/>
        {room&&<Numeric label="미입실 만료 (시작 몇 분 후)" max={1440} value={r.arrive_after} change={arrive_after=>update({arrive_after})}/>}
      </div>}
      {!instant&&<p>미리 {room?"입실":"수령"}할 수 있는 시간만큼 준비 시간을 확보하세요. {room&&"미입실 만료가 0이면 이용 종료 전까지 입실할 수 있습니다."}</p>}
      {room&&<Toggle value={r.self_start} change={self_start=>update({self_start})}>신청자가 직접 입실 처리</Toggle>}
      <Toggle value={r.self_finish} change={self_finish=>update({self_finish})}>신청자가 직접 {room?"퇴실":"반납"} 처리</Toggle>
      <Numeric label={(room?"퇴실":"반납")+" 지연 유예 (분)"} max={1440} value={r.overdue_grace} change={overdue_grace=>update({overdue_grace})}/>
      <p>유예 시간은 지연 집계에만 반영됩니다. 직원 확인이 필요한 경우 직접 처리 옵션을 해제하세요.</p>
    </Section>
    <Section title="취소와 변경" status={(r.allow_cancel===false?"직원만 취소":"직접 취소 가능")+(r.change_count?" · 변경 "+r.change_count+"회":"")}>
      <Toggle value={r.allow_cancel!==false} change={allow_cancel=>update(allow_cancel?{allow_cancel}:{allow_cancel,rebook_delay:0})}>신청자 직접 취소 허용</Toggle>
      {room&&<>
        <div className="policy-grid">
          <Numeric label="취소 후 재개방까지 (분)" max={1440} value={r.reopen_delay}
            change={reopen_delay=>update({reopen_delay})}/>
          {r.allow_cancel!==false&&r.audience!=="guests"&&
            <Numeric label="같은 회원의 재신청 대기 (분)" max={1440} value={r.rebook_delay}
              change={rebook_delay=>update({rebook_delay})}/>}
        </div>
        <p>취소한 자리만 {r.reopen_delay?r.reopen_delay+"분 뒤에":"바로"} 다시 열립니다. 대기 중인 신청이 자리를 확보하지 않았다면 취소해도 다른 예약에는 영향이 없습니다.</p>
        {!!r.rebook_delay&&<p role="status">회원이 직접 취소하면 취소 시점부터 {r.rebook_delay}분 동안 같은 장소의 겹치는 시간에 다시 신청할 수 없습니다. 직원이 취소한 경우에는 전체 대기 시간만 적용됩니다.</p>}
      </>}
      {!instant?<>
        <Numeric label="변경 가능 횟수" value={r.change_count} max={99} change={change_count=>update({change_count})}/>
        {!!r.change_count&&<>
          <Numeric label="변경 마감 (시작 몇 분 전)" max={525600} value={r.change_notice} change={change_notice=>update({change_notice})}/>
          <Toggle value={r.change_time!==false} change={change_time=>update({change_time})}>이용 날짜와 시간 변경 허용</Toggle>
          <Toggle value={r.change_quantity!==false} change={change_quantity=>update({change_quantity})}>{unit} 변경 허용</Toggle>
          <Toggle value={r.review_changes!==false} change={review_changes=>update({review_changes})}>변경 시 담당자 재승인 필요</Toggle>
          <p>변경 시점의 운영 시간과 잔여 수량을 확인합니다. 기존 신청과 이용 조건이 달라지면 새로 신청해야 할 수 있습니다.</p>
        </>}
      </>:<p>즉시 대여는 시간을 변경할 수 없습니다.</p>}
    </Section>
    <Section title="이용 연장" status={r.extension_count?r.extension_count+"회 · 회당 "+(r.extension_minutes??0)+"분":"허용 안 함"}>
      <Numeric label="연장 허용 횟수" value={r.extension_count} max={99}
        change={extension_count=>update(extension_count?{extension_count}:{extension_count,extension_minutes:0,extension_window:0,self_extend:false})}/>
      {!!r.extension_count&&<>
        <div className="policy-grid">
          <Numeric label="1회 연장 시간 (분)" value={r.extension_minutes} min={1} max={1440} change={extension_minutes=>update({extension_minutes})}/>
          <Numeric label="연장 접수 (종료 몇 분 전부터)" value={r.extension_window} max={1440} change={extension_window=>update({extension_window})}/>
        </div>
        <Toggle value={r.self_extend} change={self_extend=>update({self_extend})}>신청자가 직접 연장 가능</Toggle>
        <p>0분이면 이용 중 언제든 종료 전까지 연장할 수 있습니다. 다른 예약이나 휴관 시간과 겹치면 연장할 수 없습니다.{!room&&" 연계 물품과 함께 대여한 경우에는 연장할 수 없습니다."}</p>
      </>}
    </Section>
    <FeeEditor key={r.audience} cost={r.cost??{}} member={can(ctx.session,"member")&&r.audience!=="guests"} change={patch=>update({cost:{...r.cost,...patch}})}/>
    <Section title="이용 안내와 필수 동의" status={r.agreement?.trim()?"동의 필요":r.instructions?"안내만 표시":"미설정"}>
      <label>이용 안내<textarea rows={3} maxLength={500} value={r.instructions??""} placeholder="준비물이나 이용 방법을 입력하세요."
        onChange={e=>update({instructions:e.target.value})}/></label>
      <label>필수 동의 내용<textarea rows={4} maxLength={500} value={r.agreement??""} placeholder="신청 전 확인이 필요한 이용 조건을 입력하세요."
        onChange={e=>update({agreement:e.target.value})}/></label>
      <p>동의 내용을 입력하면 신청자가 해당 내용을 확인하고 동의해야만 접수됩니다.</p>
    </Section>
  </>;
}
