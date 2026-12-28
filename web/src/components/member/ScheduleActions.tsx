"use client";

import { CalendarPlus } from "lucide-react";
import type { Receipt } from "@/lib/applications";
import { saveSchedule } from "@/lib/memberCalendar";

export function ScheduleActions({entry,site}:{entry:Receipt;site:string}){
  if(entry.state==="canceled"||entry.state==="declined"){
    return <small>개인 캘린더에 저장한 일정이 있다면 삭제해 주세요.</small>;
  }
  if((entry.state!=="approved"&&entry.state!=="in_use")||entry.ends<=entry.starts)return null;
  return <div className="schedule-download">
    <button className="link" type="button" onClick={()=>saveSchedule(entry,site)}>
      <CalendarPlus aria-hidden size={17}/>{entry.calendar_revision?"변경 일정 저장":"캘린더에 추가"}
    </button>
    <small>{entry.calendar_revision?"같은 일정이 두 번 보이면 이전 시간을 삭제해 주세요.":"일정이 바뀌면 캘린더도 직접 수정해 주세요."}</small>
  </div>;
}
