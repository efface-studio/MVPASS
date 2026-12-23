"use client";

import { useEffect, useState } from "react";
import { ArrowDownToLine, CircleAlert } from "lucide-react";
import { OrganizationBrand } from "@/components/OrganizationBrand";
import { Brand, Loading } from "@/components/Shared";
import { request, stamp } from "@/lib/api";
import { installs, packageSize, type DownloadPermit } from "@/lib/install";

const reference=/^[A-Za-z0-9_-]{43}$/;
const invitation=/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/;

async function retrieve(ref:string, signal:AbortSignal,code?:string) {
  return request<DownloadPermit>(code?"/open":"/"+ref+"/info",
    code?"POST":"GET",code?{code}:undefined,undefined,signal,"install");
}

export function Install() {
  const [data,setData]=useState<DownloadPermit>();
  const [failed,fail]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();
    const code=window.location.hash.slice(1);
    const ref=(code?code.split(".")[0]:new URLSearchParams(window.location.search).get("ref"))??"";
    let timer:number|undefined;
    let refreshing=false;
    async function load(initial=false) {
      if(refreshing||abort.signal.aborted)return;
      refreshing=true;
      try {
        if(!reference.test(ref)||(code&&!invitation.test(code)))throw new Error();
        const info=await retrieve(ref,abort.signal,initial?code:undefined);
        if(abort.signal.aborted)return;
        if(initial&&code) window.history.replaceState(null,"","/install?ref="+ref);
        setData(info);
        fail(false);
        window.clearTimeout(timer);
        timer=window.setTimeout(()=>void load(),Math.min(60000,Math.max(1,info.expires-info.now)*1000));
      } catch {
        if(!abort.signal.aborted){ fail(true);setData(undefined); }
      } finally { refreshing=false; }
    }
    const visible=()=>{ if(!document.hidden)void load(); };
    void load(true);
    document.addEventListener("visibilitychange",visible);
    return ()=>{ abort.abort();window.clearTimeout(timer);document.removeEventListener("visibilitychange",visible); };
  },[]);
  return <OrganizationBrand name={data?.organization??""} branding={data?.branding}>
    <main className="install-page">
      <header><Brand/>{data&&<strong>{data.organization}</strong>}</header>
      {failed?<section className="install-unavailable" role="alert">
        <CircleAlert size={36} aria-hidden/>
        <h1>설치 링크를 열 수 없습니다</h1>
        <p>네트워크를 확인한 뒤 받은 링크를 다시 열어 주세요. 링크가 만료되거나 회수됐다면 기관 관리자에게 새 링크를 요청하세요.</p>
        <button type="button" className="btn" onClick={()=>window.location.reload()}>다시 확인</button>
      </section>:data?<AppFile permit={data}/>:<Loading/>}
    </main>
  </OrganizationBrand>;
}

function AppFile({permit}:{permit:DownloadPermit}) {
  const app=permit.package;
  const meta=installs[app.platform];
  const ios=app.platform==="ios";
  const manifest=ios&&permit.manifest
    ? "itms-services://?action=download-manifest&url="+encodeURIComponent(permit.manifest):null;
  return <>
    <section>
      <span className="install-label">{meta.name} · v{app.version}</span>
      <h1>MVPASS 키오스크 설치</h1>
      <p>{meta.supported}</p>
      <div className="install-file">
        <div><strong>{app.name}</strong><span>{packageSize(app)}</span></div>
        <p>{stamp(permit.expires)}까지 다운로드 가능 (한국 시간)</p>
      </div>
      {app.platform==="windows"&&!app.certificate&&
        <p className="notice">Windows 게시자 서명이 없는 파일입니다. 기관의 설치 정책과 아래 SHA-256 값을 확인하세요.</p>}
      <a className="btn primary install-cta" href={manifest??permit.download}><ArrowDownToLine/>
        {manifest?"이 기기에 설치":meta.name+"용 파일 다운로드"}</a>
      {ios&&<a className="link" href={permit.download}>담당자용 IPA 파일 받기</a>}
      <details>
        <summary>파일 무결성 확인</summary>
        <span>SHA-256</span><code>{app.sha256}</code>
        {app.certificate&&<><span>서명 인증서 SHA-256</span><code>{app.certificate}</code></>}
      </details>
    </section>
    <section>
      <h2>설치와 연결 방법</h2>
      <ol>
        <li>{meta.note}</li>
        <li>기관 관리자 페이지의 키오스크 메뉴에서 기기마다 계정을 만드세요.</li>
        <li>앱을 열고 기관 코드가 포함된 키오스크 아이디와 비밀번호로 로그인하세요. 기존 연결은 업데이트 후에도 유지됩니다.</li>
      </ol>
    </section>
  </>;
}
