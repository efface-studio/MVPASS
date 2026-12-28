import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { koreanTime, localDate } from "@/lib/api";
import { CalendarField } from "./CalendarField";
import { Modal } from "./Shared";
import { Picker } from "./Picker";

type Mode = 7|14|30|"이번 달"|"지난달"|"지정";
export type Range = {mode:Mode; start?:string; end?:string; compare?:string};
type Props = {value:Range; onChange:(value:Range)=>void};

function shift(day:string,offset:number){
  return localDate(koreanTime(day+"T00:00")+offset*86400).slice(0,10);
}

function today(){return localDate(Date.now()/1000).slice(0,10);}

export function InsightRange({value,onChange}:Props){
  const [open,setOpen]=useState("");
  function preset(mode:Exclude<Mode,"지정">){
    const date=today();
    const first=date.slice(0,7)+"-01";
    const last=shift(first,-1);
    if(mode==="이번 달")onChange({mode,start:first,end:date});
    else if(mode==="지난달")onChange({mode,start:last.slice(0,7)+"-01",end:last});
    else onChange({mode});
  }
  return <>
    <div role="group" aria-label="조회 기간" className="insight-range">
      {([7,14,30,"이번 달","지난달"] as const).map(n=><button type="button" key={n}
        aria-pressed={value.mode===n} onClick={()=>preset(n)}>{typeof n==="number"?n+"일":n}</button>)}
      <button type="button" aria-haspopup="dialog" aria-pressed={value.mode==="지정"}
        onClick={()=>setOpen(today())}><CalendarDays size={15} aria-hidden/>기간 설정</button>
    </div>
    {open&&<RangeEditor value={value} today={open} close={()=>setOpen("")}
      onChange={next=>{onChange(next);setOpen("");}}/>}
  </>;
}

function RangeEditor({today,value,close,onChange}:Props&{today:string;close:()=>void}){
  const [start,from]=useState(value.start??shift(today,1-Number(value.mode)));
  const [end,to]=useState(value.end??today);
  const [custom,setCustom]=useState(Boolean(value.compare));
  const [base,choose]=useState(value.compare??"");
  const days=(koreanTime(end+"T00:00")-koreanTime(start+"T00:00"))/86400+1;
  const prior=custom&&base?base:shift(start,-days);
  const last=shift(prior,days-1);
  const allowed=(d:string)=>d>="2000-01-01"&&d<=today;
  const valid=days>=1&&days<=366;
  return <Modal title="조회 기간과 비교 기준" save="통계 보기" close={close} onSave={async()=>{
    if(!valid||!allowed(start)||!allowed(end))throw Error("시작일부터 최대 366일을 선택해 주세요.");
    if(last>=start)throw Error("비교 기간이 조회 기간과 겹칩니다. 더 이른 날짜를 선택해 주세요.");
    onChange({mode:"지정",start,end,compare:custom?prior:undefined});
  }}>
    <div className="insight-dates">
      <label>시작일<CalendarField required name="start" label="시작일" available={allowed} value={start} onChange={from}/></label>
      <label>종료일<CalendarField required name="end" label="종료일" available={allowed} value={end} onChange={to}/></label>
    </div>
    <label>비교 기준<Picker label="비교 기준" value={custom?"custom":"last"} onChange={key=>setCustom(key==="custom")}
      options={[{value:"last",label:"바로 앞의 같은 기간"},{value:"custom",label:"비교 시작일 지정"}]}/></label>
    {custom&&<label>비교 시작일<CalendarField required name="compare" label="비교 시작일" value={prior}
      available={day=>day>="1998-01-01"&&day<=shift(start,-Math.max(1,days))} onChange={choose}/></label>}
    <p className="muted" role="status">{valid?"비교 기간 "+prior+" ~ "+last+" · "+days+"일":"시작일부터 최대 366일을 선택해 주세요."}</p>
    {end===today&&<p className="muted">오늘은 아직 집계 중이므로 비교 기간의 마지막 날도 같은 시각까지만 셉니다.</p>}
  </Modal>;
}
