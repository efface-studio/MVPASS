"use client";

import {useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode} from "react";
import {flushSync} from "react-dom";
import {request} from "@/lib/api";
import {listenForSessionChange,sessionTime,type ProtectedArea} from "@/lib/session";

type SignedIn={csrf:string;expires_at:number};

export function SessionBoundary<T extends SignedIn>({area,session,update,children,listenAs=area}:{
  area:ProtectedArea;listenAs?:ProtectedArea;session:T;update:(value:T|null)=>void;children:ReactNode;
}){
  const {csrf,expires_at}=session;
  const receive=useEffectEvent(update);
  const [offline,block]=useState(false);
  const retry=useRef<()=>void>(undefined);
  useLayoutEffect(()=>{
    let active=true,masked=false;
    let controller:AbortController|undefined;
    const root=document.documentElement;
    const deadline=Number.isFinite(expires_at)?expires_at*1000:Infinity;
    let expiry:number|undefined;
    // Include top-layer dialogs. Do not reveal the previous session during history restoration.
    function mask(value:boolean){
      if(value===masked)return;
      masked=value;
      root.toggleAttribute("data-checking-session",masked);
    }
    function exit(){
      if(!active)return;
      active=false;
      controller?.abort();
      mask(true);
      receive(null);
    }
    function expire(){
      if(!active||!Number.isFinite(deadline))return;
      const delay=deadline-sessionTime();
      if(delay<=0){exit();return;}
      expiry=window.setTimeout(expire,Math.min(delay,2147483647));
    }
    async function check(){
      if(!active||document.hidden||controller)return;
      if(deadline<=sessionTime()){exit();return;}
      const task=new AbortController();
      controller=task;
      const timeout=window.setTimeout(()=>task.abort(),12000);
      try{
        const value=await request<T>("/me","GET",undefined,undefined,task.signal,area);
        if(!active||controller!==task)return;
        if(!value||value.csrf!==csrf||value.expires_at*1000<=sessionTime()){exit();return;}
        // Unmask only after React has committed the verified view, including changed permissions.
        if(masked){
          flushSync(()=>{receive(value);block(false);});
          mask(false);
        }else receive(value);
      }catch{
        if(active&&controller===task&&masked){
          flushSync(()=>block(true));
          mask(false);
        }
      }finally{
        window.clearTimeout(timeout);
        if(controller===task)controller=undefined;
      }
    }
    function hide(){
      mask(true);
      controller?.abort();
      controller=undefined;
    }
    function resume(){
      if(document.hidden)hide();
      else void check();
    }
    function restore(event:PageTransitionEvent){
      if(event.persisted&&masked)void check();
    }
    const remove=listenForSessionChange(listenAs,exit,()=>{hide();void check();});
    retry.current=()=>{mask(true);void check();};
    expire();
    if(document.hidden)hide();
    // Poll only privileged views while visible. Member views recheck on return.
    const heartbeat=area==="member"?undefined:window.setInterval(check,area==="admin"?10000:60000);
    window.addEventListener("pagehide",hide);
    window.addEventListener("pageshow",restore);
    document.addEventListener("visibilitychange",resume);
    if(area==="admin"){
      window.addEventListener("focus",check);
      window.addEventListener("fp:permissions",check);
    }
    return ()=>{
      active=false;
      controller?.abort();
      retry.current=undefined;
      window.clearTimeout(expiry);
      window.clearInterval(heartbeat);
      remove();
      window.removeEventListener("pagehide",hide);
      window.removeEventListener("pageshow",restore);
      document.removeEventListener("visibilitychange",resume);
      window.removeEventListener("focus",check);
      window.removeEventListener("fp:permissions",check);
      mask(false);
    };
  },[area,listenAs,csrf,expires_at]);
  if(offline)return <div className="session-interrupted" role="alert">
    <p>로그인 상태를 확인할 수 없어요. 인터넷 연결을 확인해 주세요.</p>
    <button type="button" className="btn primary" onClick={()=>retry.current?.()}>다시 확인</button>
  </div>;
  return <>{children}</>;
}
