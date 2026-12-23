export type ProtectedArea="member"|"admin"|"platform";
export type Area=ProtectedArea|"install";

export const sessionEvent=(area:Area)=>area==="admin"?"fp:logout":"mvpass:"+area+":logout";

// Each origin already has a separate cookie jar. Never include an account ID or credential.
const broadcastName=(area:Area)=>"mvpass-v1:session:"+area;

// Keep the listener's own channel as the sender. A second object in this tab
// would also send a logout to the page that just signed in.
const channels=new Map<ProtectedArea,BroadcastChannel>();

function connect(area:ProtectedArea){
  try{
    if(typeof BroadcastChannel!=="undefined")return new BroadcastChannel(broadcastName(area));
  }catch{
    // Some privacy modes expose the constructor but reject its use.
  }
}

export function announceSessionChange(area:Area,action:"close"|"check"="close"){
  if(area==="install"||typeof window==="undefined")return;
  const active=channels.get(area);
  const channel=active??connect(area);
  if(channel){
    try{
      channel.postMessage(action);
      // Keep sending logout to older open tabs. A check only needs one delivery.
      if(action==="check")return;
    }catch{
      // Fall back to the storage event.
    }finally{
      if(!active)channel.close();
    }
  }
  try{
    const key=broadcastName(area);
    localStorage.setItem(key,action);
    localStorage.removeItem(key);
  }catch{
    // No persistent session markers. Visibility and focus checks can still run.
  }
}

export function listenForSessionChange(area:ProtectedArea,close:()=>void,check:()=>void){
  const key=broadcastName(area);
  const name=sessionEvent(area);
  const channel=connect(area);
  function receive(action:unknown){
    if(action==="check")check();
    if(action==="close")close();
  }
  function changed(event:StorageEvent){
    if(event.key===key)receive(event.newValue);
  }
  if(channel){
    channels.set(area,channel);
    channel.onmessage=event=>receive(event.data);
  }
  let storage=false;
  try{
    // WebKit may not subscribe a fresh, already signed-in tab until its first read.
    localStorage.getItem(key);
    storage=true;
  }catch{
    // Browser storage is unavailable.
  }
  window.addEventListener(name,close);
  window.addEventListener("storage",changed);
  if(!channel&&!storage)window.addEventListener("focus",check);
  return ()=>{
    window.removeEventListener(name,close);
    window.removeEventListener("storage",changed);
    window.removeEventListener("focus",check);
    if(channel){
      if(channels.get(area)===channel)channels.delete(area);
      channel.close();
    }
  };
}

// Adjust the displayed time from same-origin API responses. The API enforces each deadline.
export const clockChange="fp:clock";
let serverOffset=0;
export function syncSessionClock(response:Response){
  const time=Date.parse(response.headers.get("date")??"");
  if(!Number.isFinite(time))return;
  const previous=serverOffset;
  serverOffset=time-Date.now();
  if(Math.abs(previous-serverOffset)>1000)window.dispatchEvent(new Event(clockChange));
}
export const sessionTime=()=>Date.now()+serverOffset;
