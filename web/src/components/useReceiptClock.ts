"use client";

import {applicationStatus,type Receipt} from "@/lib/applications";
import {useServiceTime} from "./useServiceTime";

export function useReceiptClock(rows:readonly Receipt[]){
  return useServiceTime(rows.flatMap(row=>[
    row.start_from??row.starts,row.change_until,row.cancel_until,row.deadline,
    row.pickup_until,row.ends-(row.extension_window??0)*60,row.ends,
  ]));
}

const cancelMessage="취소 마감이 지났습니다. 담당자에게 문의해 주세요.";

export function receiptAt(row:Receipt,now:number){
  // Staff may record attendance after the event. Keep its approved state distinct from attendance.
  const eventEnded=!!row.event_id&&row.state==="approved"&&row.ends<=now;
  const waiting=row.state==="waiting"||row.state==="pending";
  const expires=Math.min(row.ends,row.deadline??Infinity,
    row.state==="approved"?(row.pickup_until??Infinity):Infinity);
  const expirable=waiting||(row.state==="approved"&&!row.event_id);
  const entry:Receipt=expirable&&expires<=now?{...row,state:"expired"}:row;
  const active=entry.state==="approved"||entry.state==="waiting"||entry.state==="pending";
  const showCancel=active&&!eventEnded&&entry.cancel_allowed!==false;
  const cancelClosed=showCancel&&entry.cancel_until!==undefined&&entry.cancel_until<=now;
  const canCancel=showCancel&&!cancelClosed;
  const status=eventEnded?"행사 종료":applicationStatus(entry);
  const reason=eventEnded?"행사가 종료되어 신청을 취소할 수 없습니다.":cancelMessage;
  return {entry,status,eventEnded,canCancel,cancelClosed,reason};
}
