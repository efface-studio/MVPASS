export type ProtectedArea="member"|"admin"|"platform";
export type Area=ProtectedArea|"install";

export const sessionEvent=(area:Area)=>area==="admin"?"fp:logout":"mvpass:"+area+":logout";

// Each origin already has a separate cookie jar. Never include an account ID or credential.
const broadcastName=(area:Area)=>"mvpass-v1:session:"+area;

export function announceSessionChange(area:Area,action:"close"|"check"="close"){
  if(area==="install"||typeof window==="undefined")return;
  try{
    // Storage events reach other tabs, never this document. No persistent login markers.
    const key=broadcastName(area);
    localStorage.setItem(key,action);
    localStorage.removeItem(key);
  }catch{
    // Storage can be denied. The next foreground check still consults the server.
  }
}

export function listenForSessionChange(area:ProtectedArea,close:()=>void,check:()=>void){
  function changed(event:StorageEvent){
    if(event.key!==broadcastName(area))return;
    if(event.newValue==="check")check();
    if(event.newValue==="close")close();
  }
  const name=sessionEvent(area);
  window.addEventListener(name,close);
  window.addEventListener("storage",changed);
  return ()=>{
    window.removeEventListener(name,close);
    window.removeEventListener("storage",changed);
  };
}

// Date is used only for local display expiry. The API enforces the real session deadline.
let serverOffset=0;
export function syncSessionClock(response:Response){
  const time=Date.parse(response.headers.get("date")??"");
  if(Number.isFinite(time))serverOffset=time-Date.now();
}
export const sessionTime=()=>Date.now()+serverOffset;
