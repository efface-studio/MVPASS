import { tenantLink } from "@/lib/tenantAddress";
import { Check, Copy, Download, ExternalLink, Monitor, QrCode, Smartphone, Tablet } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorText, request, segment, stamp, useResource } from "@/lib/api";
import { installs, packageSize, platforms, type DownloadCenter, type IssuedLink, type Platform } from "@/lib/install";
import { CodeImage } from "./CodeImage";
import { Picker } from "./Picker";
import { Loading, Modal } from "./Shared";
import "./app-downloads.css";

const devices = { android: Smartphone, ios: Tablet, windows: Monitor };
const times = [
  {value:"15",label:"15분"},
  {value:"60",label:"1시간"},
  {value:"1440",label:"24시간"},
];

export function AppDownloads({csrf}:{csrf:string}) {
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className="btn" onClick={()=>setOpen(true)}><Download/>앱 다운로드</button>
    {open && <Manager csrf={csrf} close={()=>setOpen(false)}/>}
  </>;
}

function Manager({csrf,close}:{csrf:string; close:()=>void}) {
  const [revision,refresh]=useState(0);
  const {data,error}=useResource<DownloadCenter>("/install",revision,30000);
  const [selected,choose]=useState<Platform>();
  const [minutes,setMinutes]=useState("60");
  const [invite,show]=useState<IssuedLink>();
  const [remove,confirm]=useState<string>();
  const [working,wait]=useState(false);
  const [notice,tell]=useState("");
  const active=selected ?? platforms.find(p=>data?.packages[p]) ?? "android";
  const app=data?.packages[active];
  const details=installs[active];
  const links=data?.links.filter(link=>link.platform===active);
  const removal=links?.find(link=>link.id===remove);

  async function issue() {
    const link=await request<IssuedLink>("/install","POST",{platform:active,minutes:Number(minutes)},csrf);
    show(link);
    refresh(r=>r+1);
  }
  async function share(id:string) {
    wait(true);
    tell("");
    try { show(await request<IssuedLink>("/install/"+segment(id)+"/share","POST",undefined,csrf)); }
    catch(e) { tell(errorText(e)); refresh(r=>r+1); }
    finally { wait(false); }
  }
  async function revoke() {
    if (!remove) return;
    await request("/install/"+segment(remove),"DELETE",undefined,csrf);
    confirm(undefined);
    tell("설치 링크를 회수했습니다.");
    refresh(r=>r+1);
  }

  if(invite) return <Issued invite={invite} close={close} back={()=>show(undefined)}/>;
  if(removal) return <Modal key="revoke" close={()=>confirm(undefined)} title="설치 링크 회수" danger save="회수하기" onSave={revoke}>
    <p>{details.name} · {stamp(removal.expires)} 만료 예정</p>
    <p>링크와 QR로 더 이상 다운로드할 수 없습니다. 이미 받은 파일과 연결된 단말은 그대로 유지됩니다.</p>
  </Modal>;
  return <Modal key="manager" title="키오스크 앱 다운로드" close={close}
    onSave={app&&!working ? issue : undefined} save="설치 링크 발급">
    {!data ? <Loading shape="list" error={error}/> : <div className="app-downloads">
      <div className="app-targets" role="group" aria-label="운영체제">
        {platforms.map(key=>{
          const Icon=devices[key];
          return <button type="button" key={key} aria-pressed={active===key}
            disabled={working} onClick={()=>{choose(key);tell("");}}>
            <Icon size={23} aria-hidden/>{installs[key].name}
          </button>;
        })}
      </div>
      <div className="app-release" aria-live="polite">
        <strong>{details.supported}</strong>
        {app ? <>
          <p>{app.name} · v{app.version} · {packageSize(app)}</p>
          {active==="windows"&&<p>Windows 게시자 서명이 없습니다. 설치 전 기관의 보안 정책을 확인하세요.</p>}
          {active==="ios"&&<p>{details.note}</p>}
          <details><summary>파일 무결성 확인</summary><span>SHA-256</span><code>{app.sha256}</code></details>
        </> : <p>{details.unavailable}</p>}
      </div>
      {app && <>
        <label>링크 유효 시간<Picker label="링크 유효 시간" value={minutes} options={times} onChange={setMinutes}/></label>
        <p>설치할 기기에서 링크를 열거나 QR을 스캔하세요. 처음 연결할 때는 키오스크 계정으로 로그인하세요.</p>
      </>}
      {notice&&<p role="status">{notice}</p>}
      {!!links?.length&&<section className="app-invitations">
        <h3>사용 중인 링크 <span>{links.length}</span></h3>
        <ul>{links.map(link=><li key={link.id}>
          <div><b>{stamp(link.expires)} 만료</b>
            <small>{link.site_name ? link.site_name+" · " : ""}{link.issuer} · 다운로드 요청 {link.downloads}회</small>
          </div>
          <div className="actions">
            <button type="button" className="btn" disabled={working} onClick={()=>void share(link.id)}><QrCode/>링크·QR</button>
            <button type="button" className="link" disabled={working} onClick={()=>confirm(link.id)}>회수</button>
          </div>
        </li>)}</ul>
      </section>}
    </div>}
  </Modal>;
}

function Issued({invite,close,back}:{invite:IssuedLink;close:()=>void;back:()=>void}) {
  const input=useRef<HTMLInputElement>(null);
  const [status,setStatus]=useState("");
  const [expired,setExpired]=useState(false);
  useEffect(()=>{
    const timer=window.setTimeout(()=>setExpired(true),Math.max(0,invite.expires-invite.now)*1000);
    return ()=>window.clearTimeout(timer);
  },[invite]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(tenantLink(invite.url));
      setStatus("복사했습니다.");
    } catch {
      input.current?.select();
      setStatus("선택된 링크를 복사해 주세요.");
    }
  }
  return <Modal title={installs[invite.platform].name+" 설치 링크"} close={close}
    extra={<button type="button" className="btn" onClick={back}>링크 관리</button>}>
    {expired?<p role="status">설치 링크가 만료됐습니다. 링크 관리에서 새로 발급해 주세요.</p>:<div className="app-issued">
      <CodeImage label="앱 설치 링크 QR" matrix={invite.matrix}/>
      <strong>{stamp(invite.expires)}까지 사용 가능</strong>
      <p>링크가 있는 사람은 파일을 받을 수 있습니다.<br/>설치 담당자에게만 공유하세요.</p>
      <input aria-label="앱 설치 링크" ref={input} readOnly value={tenantLink(invite.url)} onFocus={e=>e.currentTarget.select()}/>
      <div className="actions">
        <button type="button" className="btn primary" onClick={()=>void copy()}>
          {status==="복사했습니다."?<Check/>:<Copy/>}링크 복사
        </button>
        <a className="btn" href={invite.url} target="_blank" rel="noreferrer">설치 화면 열기<ExternalLink/></a>
      </div>
      <p role="status">{status}</p>
    </div>}
  </Modal>;
}
