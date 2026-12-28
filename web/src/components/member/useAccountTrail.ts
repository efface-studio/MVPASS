import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { RecoveryMode } from "./Recovery";

type Menu = "login" | "signup" | "status" | RecoveryMode;
export type SignupStep = 0 | 1 | 2;
type Panel = {mode:Menu | "sent" | "changed"; step:SignupStep};
type Entry = {id:string; panel:Panel};

function mark(panel:Panel,replace=false):Entry {
  // Keep the input values and even the current panel out of persisted history.
  const id=crypto.randomUUID();
  const state={...history.state,memberPanel:id};
  if(replace)history.replaceState(state,"");
  else history.pushState(state,"");
  return {id,panel};
}

/** History belongs to the mounted, anonymous login flow. Nothing is restored on reload. */
export function useAccountTrail(start:"login"|"signup",clearError:()=>void){
  const [panel,show]=useState<Panel>({mode:start,step:0});
  const stack=useRef<Entry[]>([]);
  const index=useRef(0);
  const limit=useRef(0);

  function display(next:Panel){
    clearError();
    show(next);
    window.scrollTo({top:0,behavior:"instant"});
  }

  const restore=useEffectEvent((event:PopStateEvent)=>{
    const position=stack.current.findIndex(entry=>entry.id===event.state?.memberPanel);
    // Other history belongs to the institution home, a prior login, or another page.
    if(position<0)return;
    if(position>limit.current){
      // Edited answers must be checked with Next before returning to a later step.
      if(position>index.current)history.go(index.current-position);
      return;
    }
    const next=stack.current[position]?.panel;
    if(!next)return;
    if(next.mode!=="signup")limit.current=Math.min(limit.current,position+1);
    index.current=position;
    display(next);
  });
  useEffect(()=>{
    function pop(event:PopStateEvent){restore(event);}
    window.addEventListener("popstate",pop);
    return ()=>window.removeEventListener("popstate",pop);
  },[]);

  function open(mode:Exclude<Menu,"login">,step:SignupStep=0){
    if(!stack.current.length || stack.current[index.current]?.id!==history.state?.memberPanel){
      const base:Panel=panel.mode==="signup"?panel:{mode:"login",step:0};
      stack.current=[mark(base,true)];
      index.current=0;
    }
    const next={mode,step};
    stack.current.splice(index.current+1,Infinity,mark(next));
    index.current+=1;
    limit.current=index.current;
    display(next);
  }

  function back(step?:SignupStep){
    if(index.current>0&&stack.current[index.current]?.id===history.state?.memberPanel){
      history.go(step===undefined?-1:Math.min(-1,step-panel.step));
    }else finish("login");
  }

  function finish(mode:"login"|"sent"|"changed"){
    const position=stack.current[index.current]?.id===history.state?.memberPanel?index.current:0;
    stack.current=[];
    index.current=limit.current=0;
    if(position)history.go(-position);
    display({mode,step:0});
  }

  function edit(){limit.current=index.current;}
  return {...panel,open,back,finish,edit};
}
