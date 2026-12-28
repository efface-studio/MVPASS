import { Picker } from "../Picker";
import { tenantLabel } from "@/lib/tenantAddress";
import { useState } from "react";
import { ChevronLeft } from "lucide-react";
import { request } from "@/lib/api";
import { Modal } from "../Shared";
import {
  greetings, languages, langNames, systems, systemNames, toggle,
  type Display, type Kind, type Language, type Overview, type System,
} from "./ota";

type Props = {
  data:Overview;
  initial:Display;
  csrf:string;
  cancel:()=>void;
  done:(message:string,committed:number)=>void;
};

function invalid(value:string) {
  const text=value.trim();
  if (!text) return false;
  const parts=text.split("{기관명}");
  return parts.length!==2 || /[<>{}]/.test(parts.join("")) || text.split("\n").length>2 ||
    Array.from(text.replace("\n","")).some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127);
}

function GreetingFields({value,change}:{value:Display;change:(d:Display)=>void}) {
  return <section className="op-block">
    <h2>환영 화면</h2>
    <p>빈칸은 기본 문구로 표시됩니다. 문구에 {"{기관명}"}을 한 번 넣어 주세요. 80자까지 입력하고 한 번 줄을 바꿀 수 있습니다.</p>
    <div className="op-fields">
      {languages.map(lang=><label key={lang}>{langNames[lang]}
        <textarea rows={3} maxLength={80} value={value[lang]} aria-invalid={invalid(value[lang])}
          placeholder={greetings[lang]} onChange={e=>change({...value,[lang]:e.target.value})}/>
        {invalid(value[lang])&&<small className="ota-invalid">기관명 표기와 줄 수를 확인하세요. 꺾쇠와 추가 중괄호는 쓸 수 없습니다.</small>}
      </label>)}
      <label>첫 화면 언어<Picker label="첫 화면 언어" value={value.language} onChange={choice=>{
        const language=languages.find(l=>l===choice);
        if(language)change({...value,language});
      }} options={languages.map(value=>({value,label:langNames[value]}))}/></label>
      <label>배경<Picker label="배경" value={value.background} onChange={background=>{
        if(background==="lobby"||background==="light"||background==="white")change({...value,background});
      }} options={[{value:"lobby",label:"로비 사진"},{value:"light",label:"밝은 로비 사진"},{value:"white",label:"흰색"}]}/></label>
    </div>
    <label className="check"><input type="checkbox" checked={value.large} onChange={e=>change({...value,large:e.target.checked})}/>큰 글씨로 시작</label>
    <p className="op-hint">방문자가 고른 언어와 글자 크기는 이용을 마칠 때까지 유지됩니다.</p>
  </section>;
}

function Sample({name,display}:{name:string;display:Display}) {
  const lang:Language=display.language;
  const value=(display[lang].trim()||greetings[lang]).replace("{기관명}",()=>name);
  return <figure className={"ota-preview "+display.background+(display.large?" large":"")}>
    <figcaption>문구 미리보기 · {langNames[lang]}</figcaption>
    <b lang={lang}>{value}</b>
  </figure>;
}

export function PublishUpdate({data,csrf,initial,cancel,done}:Props) {
  const [base]=useState(data);
  const [kind,select]=useState<Kind>("display");
  const [title,name]=useState("");
  const [display,change]=useState(initial);
  const [platforms,setPlatforms]=useState<System[]>([...systems]);
  const [ids,setIds]=useState<string[]>([]);
  const [query,search]=useState("");
  const [confirm,review]=useState(false);
  const active=base.organizations.filter(o=>o.active);
  const filtered=active.filter(org=>(org.name+" "+org.slug+" "+tenantLabel(org.slug)).toLowerCase().includes(query.trim().toLowerCase()));
  const selected=active.filter(o=>ids.includes(o.id));
  const targets=selected.flatMap(org=>platforms.map(platform=>({org,platform,file:org.packages[platform]})));
  const count=selected.reduce((n,o)=>n+o.devices.filter(d=>platforms.includes(d.system)).length,0);
  const screen=kind==="display";
  const missing=!screen&&targets.some(t=>!t.file);
  const issue=!title.trim()?"발행 제목을 입력하세요.":!ids.length?"대상 기관을 선택하세요.":
    !platforms.length?"운영체제를 선택하세요.":targets.length>3000?"기관과 운영체제 조합을 3,000개 이하로 나누어 주세요.":
    screen&&languages.some(l=>invalid(display[l]))?"환영 문구를 확인하세요.":
    missing?"설치 파일이 없는 기관이나 운영체제를 해제하세요.":"";
  async function publish() {
    if(issue)return;
    const result=await request<{revision:number;targets:number}>("/ota","POST",{
      revision:base.revision,kind,title:title.trim(),
      targets:targets.map(({org,platform,file})=>({org:org.id,platform,...(screen?{}:{digest:file?.sha256})})),
      ...(screen?{display}:{}),
    },csrf,undefined,"platform");
    done("#"+result.revision+" 업데이트를 발행했습니다. 기기 현황에서 적용 여부를 확인하세요.",result.revision);
  }
  return <section className="ota">
    <button className="op-back" onClick={cancel}><ChevronLeft aria-hidden/>키오스크 업데이트</button>
    <div className="op-title"><h1>업데이트 발행</h1></div>
    <div className="op-edit">
      <div>
        <section className="op-block">
          <label className="ota-title">발행 제목<input maxLength={80} placeholder="예시  봄학기 환영 문구" value={title} onChange={e=>name(e.target.value)}/></label>
          <div className="op-tiers" role="group" aria-label="업데이트 종류">
            <button aria-pressed={screen} onClick={()=>select("display")}>환영 화면</button>
            <button aria-pressed={!screen} onClick={()=>select("app")}>앱 설치</button>
          </div>
          <p className="op-hint">{screen?"방문자가 이용을 마치고 첫 화면으로 돌아오면 반영됩니다.":"기관별로 등록된 서명 패키지를 사용합니다. 설치된 버전과 같거나 낮은 빌드는 설치하지 않습니다."}</p>
        </section>
        <section className="op-block">
          <h2>대상 선택</h2>
          <fieldset className="ota-systems"><legend>운영체제</legend>
            {systems.map(p=><label className="check" key={p}><input type="checkbox" checked={platforms.includes(p)}
              onChange={()=>setPlatforms(toggle(platforms,p))}/>{systemNames[p]}</label>)}
          </fieldset>
          <div className="op-setting-title">
            <h3>이용 중인 기관 {active.length}곳</h3>
            <div className="actions wrap"><button className="op-link" onClick={()=>setIds(active.map(o=>o.id))}>전체 선택</button>
            <button className="op-link" onClick={()=>setIds([])}>전체 해제</button></div>
          </div>
          <input type="search" aria-label="대상 기관 검색" placeholder="기관명 또는 기관 주소" value={query} onChange={e=>search(e.target.value)}/>
          <div className="ota-orgs">
            {filtered.length===0&&<p className="muted">선택할 수 있는 기관이 없습니다.</p>}
            {filtered.map(org=><label className="check" key={org.id}>
              <input type="checkbox" checked={ids.includes(org.id)} onChange={()=>setIds(toggle(ids,org.id))} aria-label={org.name+" ("+tenantLabel(org.slug)+")"}/>
              <span>{org.name}<small>{tenantLabel(org.slug)}.mvpass.kr</small></span><span>{org.devices.length}대</span>
            </label>)}
          </div>
          <p className="op-hint">전체 선택은 검색 조건과 관계없이 이용 중인 모든 기관에 적용됩니다. 추후 연결되는 기기도 이 설정을 받습니다.</p>
        </section>
        {screen?<GreetingFields value={display} change={change}/>:<section className="op-block">
          <h2>설치 파일 확인</h2>
          <p className="notice">앱 버전이 변경되면 얼굴인식 기기 승인을 다시 받아야 합니다. 먼저 시험 기기에서 확인한 다음 이용이 적은 시간에 발행하세요.</p>
          <p>Android는 기기 권한에 따라 설치 승인이 필요합니다. iPhone과 iPad는 관리자 메뉴에서 설치를 승인하거나 기기 관리 서비스로 배포하세요. Windows는 앱 폴더에 쓰기 권한이 필요합니다.</p>
          {targets.length===0?<p className="op-hint">기관과 운영체제를 선택하면 해당 설치 파일이 표시됩니다.</p>:
            <ul className="ota-files">{targets.map(({org,platform,file})=><li key={org.id+platform}>
              <div>{org.name} · {systemNames[platform]}<small>{tenantLabel(org.slug)}.mvpass.kr</small></div>
              {file?<details><summary>{file.version} · 빌드 {file.build}</summary>
                <small>{(file.size/1048576).toFixed(1)} MB · SHA-256 {file.sha256}</small>
                {file.valid_until&&<small>유효 기간 {new Date(file.valid_until*1000).toLocaleDateString("ko-KR")}까지</small>}
              </details>:<span className="ota-invalid">서명된 파일 없음</span>}
            </li>)}</ul>}
        </section>}
      </div>
      <aside className="op-review">
        <h2>발행 대상</h2>
        <strong>{selected.length}개 기관 · {count}대</strong>
        <dl><div><dt>업데이트</dt><dd>{screen?"환영 화면":"앱 설치"}</dd></div>
          <div><dt>운영체제</dt><dd>{platforms.length}종</dd></div></dl>
        {screen&&<Sample name={selected[0]?.name||"청소년센터"} display={display}/>}
        {issue&&<p className="op-hint" role="status">{issue}</p>}
        <button className="btn primary" disabled={!!issue} onClick={()=>review(true)}>발행 전 확인</button>
        <button className="btn" onClick={cancel}>취소</button>
      </aside>
    </div>
    {confirm&&<Modal title="업데이트를 발행할까요?" close={()=>review(false)} save="발행하기" onSave={publish}>
      <strong>{title}</strong>
      <p>{selected.length}개 기관 · {platforms.map(p=>systemNames[p]).join(", ")} · 현재 {count}대</p>
      <ul className="ota-scope">{selected.map(o=><li key={o.id}>{o.name} ({tenantLabel(o.slug)}.mvpass.kr)</li>)}</ul>
      <p>{screen?"이용 중인 기기는 첫 화면에서 적용합니다. 오프라인 기기는 다시 연결하면 적용합니다.":"기기 설정에 따라 자동으로 앱을 다시 시작하거나 관리자 승인을 기다립니다. 버전이 변경되면 얼굴인식 기기를 다시 승인해야 합니다."}</p>
    </Modal>}
  </section>;
}
