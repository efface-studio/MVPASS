import { Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { customerAddress } from "@/lib/tenantAddress";

export function CustomerLinks({slug,preview=false}:{slug:string;preview?:boolean}) {
  const url = customerAddress(slug);
  const [notice, say] = useState("");
  async function copy(label:string,link:string) {
    try { await navigator.clipboard.writeText(link);say(label+" 주소를 복사했습니다."); }
    catch { say("주소를 직접 선택해 복사하세요."); }
  }
  if (!url) return null;
  const local = typeof location!=="undefined" && !location.hostname.endsWith(".mvpass.kr");
  return <div className="op-addresses">
    {[{label:"회원 페이지",link:url.root},{label:"관리자 페이지",link:url.admin}].map(({label,link})=>
      <div key={label}>
        <span>{label}</span>
        {preview?<span>{link}</span>:<>
          <a href={local?(link===url.admin?"/admin":"/member")+"?org="+url.slug:link} target="_blank" rel="noopener noreferrer">{link} <ExternalLink size={14} aria-hidden/></a>
          <button type="button" className="icon" aria-label={label+" 주소 복사"} onClick={()=>copy(label,link)}><Copy/></button>
        </>}
      </div>)}
    <small role="status">{notice||(!preview&&local?"테스트 환경에서는 이 서버에서 미리 봅니다.":"")}</small>
  </div>;
}
