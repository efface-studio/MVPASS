import type { HistorySearch } from "@/lib/audit";
import { CalendarField } from "./CalendarField";
import { ListSearch } from "./ListSearch";
import { Picker } from "./Picker";
import "./history-filters.css";

type Props = {state:HistorySearch; actions?:Record<string,string>; platform?:boolean};
export function HistoryFilters({state,actions,platform}:Props) {
  const {term, search, change, filters, clear} = state;
  const {start,end,by,action} = filters;
  const names = {
    any: platform ? "작업, 기관명, 운영자, ID" : "작업, 기기명, 아이디, ID",
    actor: platform ? "운영자 아이디" : "실행자 ID 또는 기기명",
    target: platform ? "기관명, 주소 또는 대상 ID" : "대상 ID 또는 기기명",
    record: platform ? "기록 번호 또는 기관 감사 기록 ID" : "감사 기록 ID",
  };
  const active = !!(term || start || end || action || by!=="any");
  const options = Object.entries(actions ?? {}).map(([value,label])=>({value,label})).sort((a,b)=>a.label.localeCompare(b.label,"ko"));
  return <div className="history-filters" role="search" aria-label={platform?"변경 이력 검색":"감사 기록 검색"}>
    <div className="history-text">
      <Picker label="검색 기준" value={by} onChange={value=>change({by:value})}
        options={[{value:"any",label:"전체 항목"},{value:"actor",label:platform?"운영자":"실행자"},
          {value:"target",label:"대상"},{value:"record",label:platform?"기록 번호":"기록 ID"}]}/>
      <ListSearch label={platform?"변경 이력 필터":"감사 기록 필터"} value={term}
        placeholder={by === "actor" ? names.actor : by === "target" ? names.target : by === "record" ? names.record : names.any} onChange={search}/>
    </div>
    {!platform && <Picker label="작업 종류" value={action} onChange={value=>change({action:value})}
      options={[{value:"",label:"전체 작업"},...options]}/>}
    <div className="history-dates">
      <CalendarField name="start" value={start} label="시작일" available={day=>!end||day<=end} onChange={value=>change({start:value})}/>
      <span aria-hidden="true">–</span>
      <CalendarField name="end" value={end} label="종료일" available={day=>!start||day>=start} onChange={value=>change({end:value})}/>
    </div>
    <button type="button" className="link" disabled={!active} onClick={clear}>초기화</button>
  </div>;
}
