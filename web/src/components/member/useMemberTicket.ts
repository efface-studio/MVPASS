import { useEffect, useState } from "react";
import { errorText, request } from "@/lib/api";

type Pass={id:string;seconds:number;matrix:string[]};
type Status={id?:string;seconds?:number;moment?:number;state:"waiting"|"expired"|"attended"|"already_attended"|"verified"};
export type Ticket=Pass & {started:ReturnType<typeof clock>};

// Elapsed time includes the initial round trip. A clock adjustment must not extend the code.
const clock=()=>({wall:Date.now(),ticks:performance.now()});
function elapsed(start:ReturnType<typeof clock>){
  return Math.max(0,Date.now()-start.wall,performance.now()-start.ticks);
}

async function call<T>(method:"POST"|"GET"|"DELETE",csrf?:string,id?:string,controller=new AbortController()){
  const timeout=window.setTimeout(()=>controller.abort(),8000);
  try{
    const url=method==="DELETE"?"/qr?code_id="+encodeURIComponent(id??""):"/qr";
    return await request<T>(url,method,method==="POST"?{}:undefined,csrf,controller.signal,"member");
  }catch(err){
    if(controller.signal.aborted)throw new Error("응답이 늦어지고 있습니다. 연결을 확인한 뒤 다시 시도해 주세요.");
    throw err;
  }finally{window.clearTimeout(timeout);}
}

export async function issueTicket(csrf:string):Promise<Ticket>{
  const started=clock();
  const pass=await call<Pass>("POST",csrf);
  return {...pass,started};
}

export function revokeTicket(id:string,csrf:string){
  return call<void>("DELETE",csrf,id);
}

export function useMemberTicket(ticket:Ticket){
  const [status,update]=useState<Status>({state:"waiting"});
  const [seconds,tick]=useState(()=>Math.max(0,Math.ceil(ticket.seconds-elapsed(ticket.started)/1000)));
  const [warning,warn]=useState("");
  const [paused,pause]=useState(()=>document.hidden);
  const [retry,recheck]=useState(0);
  useEffect(()=>{
    let timer:number|undefined;
    let reading:AbortController|undefined;
    let limit=retry?0:ticket.seconds*1000;
    let next=retry?0:1200,failed=0,ended=false;
    let passed=0;
    function countdown(){
      passed=Math.max(passed,elapsed(ticket.started));
      const left=Math.max(0,limit-passed);
      tick(Math.ceil(left/1000));
      return left;
    }
    function finish(){
      ended=true;
      window.clearTimeout(timer);
    }
    async function read(){
      const controller=new AbortController();
      reading=controller;
      const sent=passed;
      const finalRead=sent>=limit;
      try{
        const current=await call<Status>("GET",undefined,undefined,controller);
        if(ended||reading!==controller)return;
        warn("");pause(false);
        if(current.id!==ticket.id||current.state!=="waiting"){
          update(current.id===ticket.id?current:{state:"expired"});
          finish();
          return;
        }
        limit=Math.min(limit,sent+1000*(current.seconds??0));
        failed=0;
        if(finalRead)update({state:"expired"});
      }catch(err){
        if(ended||reading!==controller)return;
        failed++;
        warn(errorText(err));
      }finally{
        if(!ended&&reading===controller){
          reading=undefined;
          if(countdown())next=passed+Math.min(1600*2**failed,6400);
          // An in-flight lookup may have read "waiting" just before a last-second scan.
          else if(!finalRead&&!failed)void read();
          else finish();
        }
      }
    }
    function step(force=false){
      window.clearTimeout(timer);
      if(ended||document.hidden)return;
      const left=countdown();
      if(!reading&&(force||!left||passed>=next))void read();
      if(left)timer=window.setTimeout(step,Math.min(500,left));
    }
    function resume(){
      if(ended)return;
      if(document.hidden){
        pause(true);
        reading?.abort();
        reading=undefined;
      }
      step(true);
    }
    step();
    document.addEventListener("visibilitychange",resume);
    window.addEventListener("online",resume);
    return ()=>{
      finish();reading?.abort();
      document.removeEventListener("visibilitychange",resume);
      window.removeEventListener("online",resume);
    };
  },[ticket,retry]);
  return {status,seconds,warning,paused,retry:()=>{warn("");recheck(n=>n+1);}};
}
