// Bound read-only requests, including time spent waiting for the response body.
// A late completion must not replace a new screen or resubmit an application.
export async function memberRead<T>(parent:AbortSignal,read:(signal:AbortSignal)=>Promise<T>):Promise<T>{
  const task=new AbortController();
  const cancel=()=>task.abort();
  if(parent.aborted)cancel();
  else parent.addEventListener("abort",cancel,{once:true});
  const timer=window.setTimeout(cancel,12000);
  try{
    // A screen can unmount in the same turn, before its first request goes out.
    await Promise.resolve();
    if(task.signal.aborted)throw new DOMException("Aborted","AbortError");
    const result=await read(task.signal);
    if(task.signal.aborted)throw new DOMException("Aborted","AbortError");
    return result;
  }catch(error){
    if(parent.aborted)throw error;
    if(task.signal.aborted)throw new Error("응답이 늦어지고 있어요. 연결을 확인한 뒤 다시 시도해 주세요.");
    if(error instanceof SyntaxError||error instanceof DOMException)throw new Error("정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
    throw error;
  }finally{
    window.clearTimeout(timer);
    parent.removeEventListener("abort",cancel);
  }
}
