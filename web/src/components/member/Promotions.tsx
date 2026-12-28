import { useState } from "react";
import { Bell } from "lucide-react";
import { errorText, request, useResource } from "@/lib/api";
import { requestTimes, type Receipt } from "@/lib/applications";
import type { Member } from "./Account";

type Promotion=Pick<Receipt,"id"|"event_name"|"event_location"|"starts"|"ends">;

export function Promotions({member,revision,refresh}:{member:Member;revision:number;refresh:()=>void}){
  const {data,retry,error}=useResource<{items:Promotion[]}>("/promotions",revision,30000,"member");
  const [pending,set]=useState("");
  const [failure,fail]=useState("");
  if(error&&!data)return <button type="button" className="link" onClick={retry}>행사 확정 알림 다시 확인</button>;
  if(!data?.items.length)return null;
  return <section className="member-promotions" aria-label="행사 확정 알림">
    <h2><Bell aria-hidden size={19}/>대기하던 행사에 자리가 났어요</h2>
    <div aria-live="polite">{data.items.map(entry=><div className="member-promotion" key={entry.id}>
      <div><strong>{entry.event_name} 참가 확정</strong>
        <p>{requestTimes(entry)}<br/>{entry.event_location}</p></div>
      <button className="btn" type="button" disabled={!!pending} aria-label={entry.event_name+" 알림 확인"} onClick={async()=>{
        set(entry.id);fail("");
        try{
          await request("/promotions/"+entry.id+"/seen","POST",{},member.csrf,undefined,"member");
          refresh();
        }catch(e){fail(errorText(e));}
        finally{set("");}
      }}>확인</button>
    </div>)}</div>
    {failure&&<p role="alert">{failure}</p>}
  </section>;
}
