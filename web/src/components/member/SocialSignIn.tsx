import { useState } from "react";
import { Link2 } from "lucide-react";
import { errorText, request, useResource } from "@/lib/api";
import { providers, type Provider, type SocialOptions } from "@/lib/social";
import type { Member } from "./Account";
import { Modal } from "../Shared";
import PasswordField from "./PasswordField";

function ProviderMark({id}:{id:Provider}) {
  if(id==="kakao")return <svg viewBox="0 0 24 24" aria-hidden><path fill="#191919" d="M12 2C5.95 2 1 5.8 1 10.6c0 3.1 2.1 5.8 5.3 7.3l-1.2 4.3c-.1.38.3.62.58.44l5.1-3.48 1.22.04c6.05 0 11-3.85 11-8.6S18.05 2 12 2Z"/></svg>;
  if(id==="naver")return <svg viewBox="0 0 24 24" aria-hidden><path fill="#03c75a" d="M2 2h6.8l6.4 9.6V2H22v20h-6.8L8.8 12.4V22H2Z"/></svg>;
  return <svg viewBox="0 0 24 24" aria-hidden>
    <path fill="#4285f4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.55c2.08-1.92 3.29-4.74 3.29-8.1Z"/>
    <path fill="#34a853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.99.66-2.25 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"/>
    <path fill="#fbbc05" d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9Z"/>
    <path fill="#ea4335" d="M12 5.36c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.58 10.58 0 0 0 12 1a11 11 0 0 0-9.82 6.05l3.66 2.84C6.71 7.29 9.14 5.36 12 5.36Z"/>
  </svg>;
}

async function redirect(id:Provider,csrf?:string,beforeRedirect?:()=>void,autoLogin?:boolean) {
  const {url} = await request<{url:string}>("/oauth/"+id+"/start","POST",{auto_login:autoLogin},csrf,undefined,"member");
  if(new URL(url).origin!=="https://"+providers[id].host)throw new Error("로그인 주소를 확인할 수 없습니다.");
  beforeRedirect?.();
  window.location.assign(url);
}

export function SignInChoices({autoLogin,beforeRedirect}:{autoLogin:boolean;beforeRedirect?:()=>void}) {
  const {data}=useResource<SocialOptions>("/oauth",0,0,"member");
  const [busy,set]=useState<Provider>();
  const [error,fail]=useState("");
  if(!data?.enabled.length)return null;
  async function begin(id:Provider) {
    if(busy)return;
    set(id);fail("");
    try {await redirect(id,undefined,beforeRedirect,autoLogin);}
    catch(err){fail(errorText(err));}
    finally {set(undefined);}
  }
  return <section className="social-signin" aria-label="간편 로그인">
    <p>간편 로그인</p>
    {data.enabled.map(id=><button key={id} type="button" className={"btn social-"+id} disabled={!!busy}
      onClick={()=>begin(id)}><ProviderMark id={id}/>{providers[id].name}{busy===id?" 연결 중":"로 로그인"}</button>)}
    {error&&<p className="notice error" role="alert">{error}</p>}
  </section>;
}

export function SocialSettings({member,refresh}:{member:Member;refresh:(value:Member)=>void}) {
  const {data}=useResource<SocialOptions>("/oauth",0,0,"member");
  const [open,toggle]=useState(false);
  const [choice,set]=useState<Provider>();
  if(!data)return null;
  const all=[...new Set([...data.enabled,...data.linked])];
  if(!all.length)return null;
  const connected=choice&&data.linked.includes(choice);
  return <>
    <button type="button" className="link" onClick={()=>toggle(true)}><Link2 size={16}/>간편 로그인 관리</button>
    {open&&!choice&&<Modal title="간편 로그인 관리" close={()=>toggle(false)}>
      <p>현재 기관에서만 사용하는 연결입니다. 다른 기관의 로그인 설정은 유지됩니다.</p>
      {all.map(id=><button type="button" key={id} className="btn social-action" onClick={()=>set(id)}>
        <ProviderMark id={id}/>{providers[id].name}<span>{data.linked.includes(id)?"연결 해제":"연결하기"}</span>
      </button>)}
    </Modal>}
    {choice&&<Modal title={providers[choice].name+(connected?" 연결을 해제할까요?":" 계정을 연결할까요?")}
      save={connected?"연결 해제":"계속"} danger={connected} close={()=>set(undefined)} onSave={async form=>{
        if(!connected)return redirect(choice,member.csrf);
        const next=await request<Member>("/oauth/"+choice+"/remove","POST",{password:form.get("password")},member.csrf,undefined,"member");
        refresh(next);
      }}>
      {connected?<><p>이 계정으로 로그인한 다른 기기도 로그아웃됩니다. 회원 아이디의 비밀번호를 입력해 주세요.</p><PasswordField/></>:
        <p>{providers[choice].name} 인증 후 현재 회원 계정의 비밀번호를 확인합니다.</p>}
    </Modal>}
  </>;
}
