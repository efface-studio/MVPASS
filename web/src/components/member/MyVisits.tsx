import {useState} from "react";
import {CalendarCheck,RefreshCw} from "lucide-react";
import {localDate,query,stamp,useResource} from "@/lib/api";
import {sessionTime} from "@/lib/session";
import {CalendarField} from "../CalendarField";
import {Loading,Modal,Pager} from "../Shared";
import "./member-records.css";

type Visit={id:string;day:string;moment:number;purpose:"attendance"|"reservation";mode:"online"|"offline";service:string|null};
type Ledger={site:string;items:Visit[];total:number};

export function MyVisits({close}:{close:()=>void}){
  const [page,move]=useState(0);
  const [day,select]=useState("");
  const [revision,reload]=useState(0);
  const path="/visits"+query({day,offset:page*20});
  const {data,error}=useResource<Ledger>(path,revision,0,"member");
  return <Modal title="출석·이용 내역" close={close}>
    <div className="my-visits">
      <div className="visit-day">
        <CalendarField name="day" label="이용 날짜" value={day} onChange={next=>{select(next);move(0);}}
          available={date=>date<=localDate(Math.floor(sessionTime()/1000)).slice(0,10)}/>
        {day&&<button className="link" type="button" onClick={()=>{select("");move(0);}}>전체</button>}
        <button className="icon" type="button" aria-label="출석 내역 새로고침" onClick={()=>reload(n=>n+1)}><RefreshCw size={18}/></button>
      </div>
      {!data?<Loading shape="list" error={error}/>:<>
        <p>{data.site} · {data.total.toLocaleString()}건</p>
        {!!data.items.length?<ol>{data.items.map(v=><li key={v.id}>
          <CalendarCheck size={19} aria-hidden/>
          <div><strong>{v.purpose==="attendance"?"출석":v.service||"예약 이용"}</strong>
            <time dateTime={new Date(v.moment*1000).toISOString()}>{v.day} {stamp(v.moment,false)}</time>
            {v.mode==="offline"&&<small>오프라인 기록 동기화 완료</small>}</div>
          <b>{v.purpose==="attendance"?"출석 확인":"이용 완료"}</b>
        </li>)}</ol>:<p role="status">{day?"선택한 날짜에 기록이 없어요.":"아직 확인된 출석이나 예약 이용 내역이 없어요."}</p>}
        <Pager total={data.total} page={page} size={20} set={move}/>
      </>}
      <small>한국 시간 기준입니다. 오프라인 출석은 키오스크가 다시 연결되면 실제 출석 시각으로 표시됩니다.</small>
    </div>
  </Modal>;
}
