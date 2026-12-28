"use client";

import { customerAddress, tenantLabel } from "@/lib/tenantAddress";
import dynamic from "next/dynamic";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import { errorText, request, textField } from "@/lib/api";
import type { Session } from "@/lib/types";
import type { Branding } from "@/lib/branding";
import { Brand, Loading } from "./Shared";
import { OrganizationBrand } from "./OrganizationBrand";
import { SessionBoundary } from "./SessionBoundary";
import { ActivateAccount } from "./StaffAccess";
import PasswordField from "./member/PasswordField";
import { LoginPreferences } from "./LoginPreferences";

const Workspace = dynamic(()=>import("./AdminWorkspace"), {loading:()=> <Loading shape="shell"/>});
const identifier=/^[a-zA-Z0-9._-]{1,64}$/;

type Institution = { name: string; slug: string; branding?: Branding };

function Login({ demo, done, organization }: { organization?: Institution; demo: boolean; done: (user: Session) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const code = organization?.slug ?? textField(f, "organization");
    const data = {
      organization: customerAddress(code)?.slug ?? code, login: textField(f, "login"), password: f.get("password"),
      auto_login: f.has("auto_login"),
    };
    if (busy) return;
    if (!identifier.test(data.organization)||!identifier.test(data.login)||typeof data.password!=="string"||!data.password||data.password.length>256) { setError("조직 코드와 계정, 비밀번호를 확인해 주세요."); return; }
    setBusy(true);
    try { done(await request<Session>("/login", "POST", data)); }
    catch (err) { setError(errorText(err)); setBusy(false); }
  }
  return <main className="signin">

    <section className="sign-panel"><form method="post" noValidate onSubmit={login}>
      <a className="sign-brand" href={organization?"/":"/home"} aria-label="MovePass 서비스 소개"><Brand /></a>
      {organization && <strong className="tenant-name">{organization.name}</strong>}
      <h1>관리자 로그인</h1>
      <p className="muted">{demo ? "테스트 계정에는 가상 정보만 입력하세요." : "출석과 예약, 신청을 관리할 계정으로 로그인하세요."}</p>
      {!organization&&<label>조직 코드<input name="organization" autoComplete="organization" placeholder="조직 코드" defaultValue={tenantLabel(new URLSearchParams(location.search).get("org")??(demo?"facepass":""))} required maxLength={64}/></label>}
      <label>계정<input name="login" autoComplete="username" placeholder="계정" defaultValue={demo ? "admin" : ""} required maxLength={64}/></label>
      <PasswordField toggleLabel="입력 내용"/>
      <LoginPreferences busy={busy}/>
      {error && <p className="notice error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? "확인 중" : "로그인"}<ArrowRight /></button>
    </form>
    <ActivateAccount area="admin" slug={organization?.slug}/></section>

  </main>;
}

export function Console({ demo, tenant=false }: { demo: boolean; tenant?: boolean }) {
  const [session, setSession] = useState<Session | null>();
  const [organization, identify] = useState<Institution>();
  const [error, fail] = useState("");
  useEffect(()=>{
    if(!tenant)return;
    const abort=new AbortController();
    fetch("/v1/tenant/info",{cache:"no-store",signal:abort.signal})
      .then(response=>{if(!response.ok) throw Error("주소를 확인할 수 없습니다."); return response.json() as Promise<Institution>;})
      .then(value=>{if(!abort.signal.aborted) identify(value);})
      .catch(()=>{if(!abort.signal.aborted) fail("기관 정보를 불러올 수 없습니다. 주소를 확인하고 다시 시도해 주세요.");});
    return ()=>abort.abort();
  },[tenant]);
  useEffect(() => {
    const abort=new AbortController();
    request<Session>("/me","GET",undefined,undefined,abort.signal)
      .then(value=>{if(!abort.signal.aborted)setSession(value);})
      .catch(()=>{if(!abort.signal.aborted)setSession(null);});
    return ()=>abort.abort();
  },[]);
  if(session===undefined||(tenant&&!organization))return <Loading shape="shell" error={error}/>;
  function refresh(value:Session|null){
    setSession(old=>old&&value&&old.csrf===value.csrf&&old.revision===value.revision&&old.site_id===value.site_id&&
      old.role===value.role&&old.expires_at===value.expires_at?old:value);
  }
  return session?<SessionBoundary session={session} area="admin" update={refresh}>
    <Workspace key={[session.org_id,session.revision,session.csrf,session.site_id,session.role].join(":")}
      session={session} demo={demo} signOut={()=>setSession(null)}/>
  </SessionBoundary>:<OrganizationBrand name={organization?.name??""} branding={organization?.branding}>
    <Login done={setSession} organization={organization} demo={demo}/>
  </OrganizationBrand>;
}
