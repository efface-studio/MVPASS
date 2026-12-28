import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { request, textField, useResource } from "@/lib/api";
import { providers, type Provider } from "@/lib/social";
import { Loading, Modal } from "../Shared";
import { updated, type WorkspaceProps } from "./options";

interface Client {
  provider: Provider;
  enabled: boolean;
  configured: boolean;
  revision: number;
  updated_at: string | null;
  callback: string;
}

type Operation = "replace" | "clear" | "switch";

function Callback({url, name}: {url: string; name: string}) {
  const [feedback, tell] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      tell("복사했습니다.");
    } catch { tell("주소를 선택해 직접 복사해 주세요."); }
  }
  return <div className="op-redirect">
    <span>Redirect URI</span>
    <div><code>{url}</code>
      <button type="button" className="btn" onClick={copy} aria-label={name+" 콜백 주소 복사"}><Copy size={16}/>복사</button>
    </div>
    <small role="status">{feedback}</small>
  </div>;
}

export function SocialSettings({user,revision}:WorkspaceProps) {
  const [version, change] = useState(0);
  const {data, error} = useResource<Client[]>("/oauth",revision+version,0,"platform");
  const [target, setTarget] = useState<{client:Client; action:Operation}>();
  const [notice, tell] = useState("");
  const app = target?.client;
  const operation = target?.action;
  const name = app && providers[app.provider].name;
  const verb = operation==="clear"?"키 삭제":operation==="switch"?app?.enabled?"사용 중지":"사용 재개":app?.configured?"키 교체":"키 등록";
  async function save(form:FormData) {
    if(!app)return;
    const replace = operation==="replace";
    const enabled=replace?form.has("enabled"):operation==="switch"&&!app.enabled;
    await request("/oauth/"+app.provider,"PUT",{
      revision:app.revision, enabled, clear:operation==="clear",
      ...(replace?{client_id:textField(form,"id"),client_secret:textField(form,"secret")||null}:{}),
    },user.csrf,undefined,"platform");
    setTarget(undefined);
    change(v=>v+1);
    tell(name+" 로그인 설정을 저장했습니다.");
  }
  return <>
    <div className="op-title"><div><h1>간편 로그인</h1>
      <p>서비스 전체에서 사용할 키를 한 번 등록한 뒤 <a href="#list" className="op-link">기업·기관 관리</a>에서 기관별 로그인 방법을 선택하세요.</p>
    </div></div>
    {notice&&<p className="notice" role="status"><Check size={16}/>{notice}</p>}
    {!data?<Loading shape="form" error={error}/>:data.map(client=>{
      const provider=providers[client.provider];
      return <section className="op-block op-client" key={client.provider}>
        <div className="op-setting-title"><h2>{provider.name} 로그인</h2>
          <strong data-on={client.enabled}>{client.enabled?"사용 중":client.configured?"사용 중지":"키 미등록"}</strong></div>
        <p><a href={provider.console} target="_blank" rel="noreferrer" className="op-link">{provider.name} 개발자 콘솔 <ExternalLink size={13} aria-hidden/></a>에 아래 주소를 등록하세요.</p>
        <Callback url={client.callback} name={provider.name}/>
        <div className="op-client-actions">
          <small>{client.updated_at?"최근 변경 "+updated(client.updated_at):"등록 후 키의 원문은 다시 표시되지 않습니다."}</small>
          <div>
            {client.configured&&<><button className="link" type="button" onClick={()=>setTarget({client,action:"clear"})}>키 삭제</button>
              <button className="btn" type="button" onClick={()=>setTarget({client,action:"switch"})}>{client.enabled?"사용 중지":"사용 재개"}</button></>}
            <button className="btn primary" type="button" onClick={()=>setTarget({client,action:"replace"})}>{client.configured?"키 교체":"키 등록"}</button>
          </div>
        </div>
      </section>;
    })}
    {app&&<Modal title={name+" 로그인 "+verb} close={()=>setTarget(undefined)} onSave={save} save={verb} danger={operation==="clear"||(operation==="switch"&&app.enabled)}>
      {operation==="replace"&&<>
        <label>{app.provider==="kakao"?"REST API 키":"Client ID"}<input name="id" autoComplete="off" spellCheck={false} autoCapitalize="off" maxLength={512} required/></label>
        <label>Client Secret{app.provider==="kakao"?" (사용 시)":""}<input name="secret" type="password" autoComplete="new-password" maxLength={512} required={app.provider!=="kakao"}/></label>
        <label className="check"><input name="enabled" type="checkbox" defaultChecked={!app.configured||app.enabled}/>등록한 키로 로그인 사용</label>
        <p className="muted">콘솔에서 등록한 앱을 변경하면 기존 회원이 계정을 다시 연결해야 합니다.</p>
      </>}
      {operation==="clear"&&<p>키를 삭제하면 다시 등록하기 전까지 모든 기관에서 이 방법으로 로그인할 수 없습니다.</p>}
      {operation==="switch"&&<p>{app.enabled?"모든 기관에서 이 로그인 방법을 숨깁니다.":"이 방법을 선택한 기관에서만 로그인 버튼이 표시됩니다."}</p>}
      {app.enabled&&<p>변경하면 기존 {name} 로그인 세션이 종료됩니다. 아이디 로그인은 유지됩니다.</p>}
    </Modal>}
  </>;
}
