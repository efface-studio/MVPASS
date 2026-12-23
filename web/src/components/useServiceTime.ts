"use client";

import {useEffect,useState} from "react";
import {clockChange,sessionTime} from "@/lib/session";

export const serviceSeconds=()=>Math.floor(sessionTime()/1000);

// One timeout per view. Calendar rules change at minute boundaries, but a slot
// or receipt can expire on any second. Always recalculate after a suspended tab.
export function useServiceTime(deadlines:readonly (number|null|undefined)[],minutes=false){
  const [now,set]=useState(serviceSeconds);
  const active=minutes||deadlines.length>0;
  let next=minutes?now-now%60+60:Infinity;
  for(const time of deadlines)if(time!=null&&time>now&&time<next)next=time;
  useEffect(()=>{
    if(!active)return;
    let timer:number|undefined;
    function refresh(){
      window.clearTimeout(timer);
      const ms=sessionTime();
      set(Math.floor(ms/1000));
      if(Number.isFinite(next)&&next*1000>ms){
        timer=window.setTimeout(refresh,Math.min(3600000,next*1000-ms));
      }
    }
    refresh();
    window.addEventListener(clockChange,refresh);
    window.addEventListener("focus",refresh);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{
      window.clearTimeout(timer);
      window.removeEventListener(clockChange,refresh);
      window.removeEventListener("focus",refresh);
      document.removeEventListener("visibilitychange",refresh);
    };
  },[active,next]);
  return now;
}
