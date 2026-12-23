"use client";

import { CalendarPlus } from "lucide-react";
import type { Receipt } from "@/lib/applications";
import { saveSchedule } from "@/lib/memberCalendar";

export function ScheduleActions({entry,site}:{entry:Receipt;site:string}){
  if((entry.state!=="approved"&&entry.state!=="in_use")||entry.ends<=entry.starts)return null;
  return <div className="schedule-download">
    <button className="link" type="button" onClick={()=>saveSchedule(entry,site)}>
      <CalendarPlus aria-hidden size={17}/>캘린더에 추가
    </button>
    <small>일정이 바뀌면 캘린더도 직접 수정해 주세요.</small>
  </div>;
}
