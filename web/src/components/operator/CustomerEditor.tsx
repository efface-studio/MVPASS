import { useRef, useState, type FormEvent } from "react";
import { Check, Eye, EyeOff, RefreshCw } from "lucide-react";
import { errorText, request, textField } from "@/lib/api";
import type { Feature, Plan } from "@/lib/features";
import { customerAddress } from "@/lib/tenantAddress";
import { OrganizationAddress } from "../OrganizationAddress";
import { CustomerLinks } from "./CustomerLinks";
import { Modal } from "../Shared";
import { extras, labels, preset, rankAllows, tiers, toggleOption, updated, type Customer, type Details, type Operator, type Option } from "./options";

const actions={ created:"기관 생성", updated:"설정 변경",paused:"일시 중지",resumed:"이용 재개" };
const codePattern="[a-zA-Z0-9._\\-]{1,64}";

function OwnerFields(){
  const [show,reveal]=useState(false);
  const password=useRef<HTMLInputElement>(null);
  function generate() {
    const field=password.current;
    if(!field)return;
    field.value=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
    reveal(true);
    field.focus();
    field.select();
  }
  return <section className="op-block">
    <h2>최초 관리자</h2>
    <p>기관 담당자는 전용 관리자 페이지에서 아래 계정으로 로그인합니다.</p>
    <div className="op-fields">
      <label>관리자 아이디<input name="owner" required pattern={codePattern} maxLength={64} placeholder="영문·숫자, 마침표, 밑줄, 하이픈" autoComplete="off"/></label>
      <div><label htmlFor="op-password">관리자 비밀번호</label>
        <div className="op-password">
          <input id="op-password" ref={password} name="password" type={show?"text":"password"} required minLength={8} maxLength={256} placeholder="8자 이상" autoComplete="new-password"/>
          <button type="button" className="icon" aria-label={show?"비밀번호 숨기기":"비밀번호 표시"} onClick={()=>reveal(!show)}>{show?<EyeOff/>:<Eye/>}</button>
        </div>
        <button className="link" type="button" onClick={generate}><RefreshCw aria-hidden/>임의 비밀번호 만들기</button>
      </div>
    </div>
    <p className="op-hint">생성 후에는 비밀번호를 다시 볼 수 없습니다. 담당자에게 전달할 정보를 안전하게 보관하세요.</p>
  </section>;
}

type Props = {user:Operator; details?:Details; saved:(org:Customer)=>void; reload:()=>void};

export function CustomerEditor({user,details,saved,reload}:Props){
  const org=details?.organization;
  const options=user.options;
  const [plan,choose]=useState<Plan>(org?.plan??"basic");
  const [features,set]=useState<Feature[]>(()=>org?.features??preset(options,plan));
  const [busy,pending]=useState(false);
  const [error,fail]=useState("");
  const [change,confirm]=useState(false);
  const [extra,askExtra]=useState<Option>();
  const [prerequisite,selectPrerequisite]=useState<Feature>();
  const additions=extras(options,plan,features);
  const needsChoice=extra&&extra.any_of.length>0&&!extra.any_of.some(key=>features.includes(key));
  const first=options.find(o=>o.key===prerequisite);
  const proposed=extra?toggleOption(options,first?toggleOption(options,features,first):features,extra):[];
  const added=proposed.filter(key=>!features.includes(key));
  const closeExtra=()=>{askExtra(undefined); selectPrerequisite(undefined);};
  function toggle(o:Option) {
    if(!features.includes(o.key)&&(!rankAllows(plan,o)||(o.any_of.length&&!o.any_of.some(k=>features.includes(k))))) {
      askExtra(o);
      return;
    }
    apply(toggleOption(options,features,o));
  }
  const [note,announce]=useState("");
  const groups=[...new Set(options.map(o=>o.group))];
  const active=org?.enabled??true;
  const [name,rename]=useState(org?.name??"");
  const [slug,identify]=useState(org?.slug??"");
  const address=customerAddress(slug);
  const changed=org&&(features.length!==org.features.length||features.some(f=>!org.features.includes(f))||name!==org.name||plan!==org.plan);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy||!features.length||(!org&&!address))return;
    const values=new FormData(e.currentTarget);
    pending(true);
    fail("");
    try {
      const base={name:name.trim(),features,plan,confirmed_extras:additions};
      const record = org ? await request<Customer>("/organizations/"+org.id,"PUT",{...base,enabled:active,revision:org.revision},user.csrf,undefined,"platform")
        : await request<Customer>("/organizations","POST",{...base,slug:address?.slug,site:textField(values,"site")||name.trim(),owner:textField(values,"owner"),password:values.get("password")},user.csrf,undefined,"platform");
      saved(record);
    }catch(err){fail(errorText(err));pending(false);}
  }
  function apply(keys:Feature[]) {
    const removed=features.filter(k=>!keys.includes(k));
    const added=keys.filter(k=>!features.includes(k));
    announce(removed.length>1?"함께 해제한 기능 · "+labels(options,removed):added.length>1?"함께 선택한 기능 · "+labels(options,added):"");
    set(keys);
  }
  return <>
    <div className="op-title"><div>
      <h1>{org?org.name:"기업·기관 추가"}</h1>
      <p>{org?org.slug+".mvpass.kr · "+(active?"이용 중":"일시 중지"):"기관 주소와 첫 사업장, 관리자 계정을 한 번에 만듭니다."}</p>
    </div></div>
    <form className="op-edit" method="post" onSubmit={submit}>
      <div>
        <section className="op-block"><h2>기본 정보</h2>
          <div className="op-fields">
            <label>기업·기관명<input required name="name" value={name} onChange={e=>rename(e.target.value)} maxLength={80} placeholder="예시 청소년센터" autoComplete="off"/></label>
            <OrganizationAddress label="기관 주소" value={slug} onChange={identify} readOnly={!!org}
              description="slug-help" invalid={!!slug&&!address}/>
            {!org&&<label>첫 사업장명 (선택)<input name="site" maxLength={80} autoComplete="off" placeholder={name||"비워 두면 기관명으로 등록"}/></label>}
          </div>
          <p className={"op-hint"+(slug&&!address?" negative":"")} id="slug-help">{slug&&!address
            ?"이 주소는 사용할 수 없습니다. 예약된 이름, 맨 앞이나 끝의 하이픈, 공백과 특수문자는 제외하세요."
            :"한글, 영문 소문자, 숫자, 하이픈으로 입력하세요. 기관 주소는 생성 후 변경할 수 없습니다."}</p>
          <CustomerLinks slug={slug} preview={!org||!active}/>
        </section>
        {!org&&<OwnerFields/>}
        <section className="op-block"><h2>이용 등급</h2>
          <p>등급을 바꾸면 해당 등급의 기본 기능이 선택됩니다. 다른 등급의 기능도 개별적으로 추가할 수 있습니다.</p>
          <div className="op-tiers" role="group" aria-label="이용 등급">
            {tiers.map(t=><button type="button" key={t} aria-pressed={t===plan} onClick={()=>{
              if(plan!==t){choose(t);set(preset(options,t));announce("");}
            }}>{t===plan&&<Check aria-hidden size={16}/>}{user.plans[t]}</button>)}
          </div>
        </section>
        <section className="op-block">
          <div className="op-setting-title">
            <h2>사용 기능 <span>{features.length}개</span></h2>
            <div className="actions"><button type="button" className="link" onClick={()=>apply(preset(options,plan))}>기본값</button>
            <button type="button" className="link" onClick={()=>{set([]);announce("");}}>전체 해제</button></div>
          </div>
          <p>연결이 필요한 기능은 함께 선택되거나 해제됩니다.</p>
          {groups.map(group=><fieldset key={group} className="op-options">
            <legend>{group}</legend>
            {options.filter(o=>o.group===group).map(o=>{
              const unavailable=!rankAllows(plan,o);
              const missing=o.any_of.length>0&&!o.any_of.some(k=>features.includes(k));
              const why=unavailable?(features.includes(o.key)?"추가 기능":user.plans[o.minimum]+" 기본 · 추가 가능"):missing?"연결할 기능 선택 필요":"";
              return <label key={o.key} className="check" title={why||undefined}>
                <input type="checkbox" aria-label={o.name} checked={features.includes(o.key)}
                  onChange={()=>toggle(o)}/>
                <span>{o.name}{why&&<small className={additions.includes(o.key)?"op-added":undefined}>{why}</small>}</span>
              </label>;
            })}
          </fieldset>)}
          <p role="status" className="op-feedback">{features.length?note:"사용할 기능을 하나 이상 선택하세요."}</p>
        </section>
        {org&&<section className="op-block">
          <h2>이용 상태</h2>
          <p>일시 중지하면 기관의 관리자와 회원이 로그아웃되고 온라인 접수가 중단됩니다. 오프라인 단말에서는 기존 사용 기한이 끝나거나 다시 연결되면 반영됩니다. 기존 기록은 보존됩니다.</p>
          <button disabled={busy||!!changed} type="button" className={"btn "+(active?"negative":"")} onClick={()=>confirm(true)}>{active?"기관 이용 일시 중지":"기관 이용 재개"}</button>
          {changed&&<p className="op-hint">설정을 먼저 저장한 뒤 이용 상태를 변경하세요.</p>}
        </section>}
        {details&&<section className="op-block">
          <h2>변경 이력</h2>
          {!details.history.length?<p>운영자가 변경한 내용이 없습니다.</p>:details.history.map(({action,login,snapshot,created_at})=>
            <details key={snapshot.revision} className="op-history"><summary>
              <strong>{actions[action]}</strong> · {user.plans[snapshot.plan]} · {snapshot.features.length}개
              <small>{updated(created_at)} · {login}</small></summary>
              <p>{snapshot.name} · {labels(options,snapshot.features)}</p>
            </details>)}
        </section>}
      </div>
      <aside className="op-review">
        <h2>{org?"기관 설정":"생성할 기관"}</h2>
        <strong>{name||"기업·기관명"}</strong>
        <span>{address?slug+".mvpass.kr":"기관 주소"}</span>
        <dl><div><dt>이용 등급</dt><dd>{user.plans[plan]}</dd></div>
          <div><dt>사용 기능</dt><dd>{features.length}개</dd></div>
          {additions.length>0&&<div className="op-added"><dt>등급 외 추가</dt><dd>{additions.length}개</dd></div>}</dl>
        {additions.length>0&&<p className="op-added">{labels(options,additions)}</p>}
        {features.length>0&&<details><summary>선택한 기능 확인</summary><p>{labels(options,features)}</p></details>}
        {error&&<div role="alert" className="notice error">{error}
          {org&&<button type="button" className="link" onClick={reload}>최신 설정 불러오기</button>}
        </div>}
        <button type="submit" className="btn primary" disabled={busy||!features.length||(!org&&!address)||changed===false}>{busy?"저장 중":org?"변경 사항 저장":"기관 생성"}</button>
        <a className="btn" href="#list">취소</a>
      </aside>
    </form>
    {extra&&<Modal title={rankAllows(plan,extra)?"연결할 기능을 선택하세요":"등급 외 기능을 추가할까요?"}
      save="기능 추가" close={closeExtra} onSave={async()=>{
        if(needsChoice&&!first)throw Error("연결할 기능을 선택하세요.");
        apply(proposed);closeExtra();
      }}>
      <p><strong>{extra.name}</strong> {rankAllows(plan,extra)?"사용에 필요한 기능을 함께 추가합니다.":"기능은 "+user.plans[extra.minimum]+" 등급부터 기본으로 제공됩니다."}</p>
      <p>현재 등급({user.plans[plan]})을 그대로 유지합니다.</p>
      {needsChoice&&<label>함께 사용할 기능<select required value={prerequisite??""} onChange={e=>selectPrerequisite(options.find(o=>o.key===e.target.value)?.key)}>
        <option value="">선택해 주세요</option>
        {options.filter(o=>extra.any_of.includes(o.key)).map(o=><option key={o.key} value={o.key}>{o.name}{rankAllows(plan,o)?"":" (등급 외)"}</option>)}
      </select></label>}
      <div className="op-extra-list">{options.filter(o=>added.includes(o.key)).map(o=><div key={o.key}>
        <span>{o.name}</span><small>{!rankAllows(plan,o)?"등급 외 추가":"연결 기능"}</small></div>)}</div>
      <p className="muted">{org?"변경 사항을 저장하면":"기관을 생성하면"} 적용됩니다.</p>
    </Modal>}
    {org&&change&&<Modal title={active?"기관 이용을 일시 중지할까요?":"기관 이용을 재개할까요?"} close={()=>confirm(false)}
      danger={active} save={active?"일시 중지":"이용 재개"} onSave={async()=>{
        saved(await request<Customer>("/organizations/"+org.id,"PUT",{name:org.name,features:org.features,plan:org.plan,confirmed_extras:extras(options,org.plan,org.features),revision:org.revision,enabled:!active},user.csrf,undefined,"platform"));
      }}>
      <p>{org.name} ({org.slug})</p>
      <p>{active?"기존 데이터를 보관하고 이 기관의 접속을 중지합니다.":"저장된 기능 설정으로 서비스를 재개합니다. 다시 로그인해야 이용할 수 있습니다."}</p>
    </Modal>}
  </>;
}
