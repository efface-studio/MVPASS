import "./visit-review.css";
import { koreanTime, localDate, query, request, segment, stamp, textField, useResource } from "@/lib/api";
import { can } from "@/lib/features";
import type { Booking, Context, Visit } from "@/lib/types";
import { CalendarField } from "./CalendarField";
import { Loading, Modal } from "./Shared";

type Review = {action:"late"|"void"|"restore";reason:string;handler:string;changed_at:number};
type Shift = Omit<Review,"action"> & {before_start:number;before_end:number;starts:number;ends:number};
const actions = {late:"사후 입력",void:"기록 취소",restore:"기록 복원"};

function Reason() {
  return <label>처리 사유<input name="reason" required maxLength={80} placeholder="변경한 이유를 입력하세요"/></label>;
}

export function LateEntry({now}:{now:number}) {
  return <>
    <label>실제 출석 시각 (한국 시간)<CalendarField name="moment" timed label="실제 출석 시각" required defaultValue={localDate(now)}/></label>
    <p>지난 7일 동안 이용 권한이 있었던 시각을 선택하세요. 입력 시각과 사유도 함께 남습니다.</p>
    <Reason/>
  </>;
}

export function VisitReview({ctx,row,close}:{ctx:Context;row:Visit;close:()=>void}) {
  const path="/visits/"+segment(row.id)+"/changes";
  const history=useResource<{items:Review[];revision:number}>(path,ctx.revision);
  const writer=ctx.session.role!=="auditor" && can(ctx.session,row.purpose==="attendance"?"manual":"reservation");
  const action=row.voided?"restore":"void";
  const current=history.data?.revision===row.revision;
  return <Modal title="출석·이용 기록 상세" close={close} save={actions[action]} danger={!row.voided}
    onSave={writer&&current ? async f=>{
      await request(path,"POST",{action,revision:row.revision,reason:textField(f,"reason")},ctx.session.csrf);
      close();
      ctx.refresh(row.voided?"기록을 복원했습니다.":"기록을 취소하고 집계에서 제외했습니다.");
    }:undefined}>
    <dl className="details">
      <dt>사용자</dt><dd>{row.user_name??"삭제된 사용자"} · {row.site_name}</dd>
      <dt>{row.purpose==="attendance"?"출석":"예약 이용"}</dt><dd>{stamp(row.moment)} {row.service}</dd>
      <dt>집계 상태</dt><dd>{row.voided?"취소됨":"집계에 포함"}</dd>
    </dl>
    {!history.data?<Loading shape="list" error={history.error}/>:!current?
      <p className="error" role="alert">기록이 변경됐습니다. 닫고 다시 확인해 주세요.</p>:<>
      {history.data.items.map((change,i)=><div className="review-entry" key={i}>
        <b>{actions[change.action]}</b> · {change.handler} · {stamp(change.changed_at)}
        <p>{change.reason}</p>
      </div>)}
      {writer&&<>
        <p>{row.voided?"원래 이용 시각으로 복원합니다. 이미 같은 기록이 있으면 복원할 수 없습니다.":"취소하면 통계와 이용 내역에서 제외됩니다. 원본과 취소 사유는 보존됩니다."}</p>
        <Reason/>
      </>}
    </>}
  </Modal>;
}

export function MoveBooking({ctx,row,close,history}:{ctx:Context;row:Booking;close:()=>void;history:boolean}) {
  const path="/reservations/"+segment(row.id);
  const moves=useResource<{items:Shift[]}>(history?path+"/moves"+query({site_id:row.site_id}):null,ctx.revision);
  return <Modal title={history?"예약 시간 변경 내역":"예약 시간 변경"} close={close} save="시간 변경"
    onSave={history?undefined:async f=>{
      const starts=koreanTime(textField(f,"starts")),ends=koreanTime(textField(f,"ends"));
      if(!(starts<ends)) throw new Error("종료 시각을 시작 시각 뒤로 설정해 주세요.");
      await request(path+"/time","PUT",{site_id:row.site_id,before_start:row.starts,before_end:row.ends,starts,ends,reason:textField(f,"reason")},ctx.session.csrf);
      close();
      ctx.refresh("예약 시간을 변경했습니다.");
    }}>
    <dl className="details"><dt>예약</dt><dd>{row.service} · {row.user_name}</dd>
      <dt>현재 시간</dt><dd>{stamp(row.starts)} – {stamp(row.ends)}</dd></dl>
    {history ? !moves.data?<Loading error={moves.error} shape="list"/>:moves.data.items.map((item,i)=>
      <div key={i} className="review-entry"><b>{item.handler} · {stamp(item.changed_at)}</b>
        <p>이전 {stamp(item.before_start)} – {stamp(item.before_end)}</p>
        <p>변경 {stamp(item.starts)} – {stamp(item.ends)}</p><p>{item.reason}</p></div>):<>
      <label>새 시작 (한국 시간)<CalendarField name="starts" timed label="새 시작 일시" required defaultValue={localDate(row.starts)}/></label>
      <label>새 종료 (한국 시간)<CalendarField name="ends" timed label="새 종료 일시" required defaultValue={localDate(row.ends)}/></label>
      <Reason/>
    </>}
  </Modal>;
}
