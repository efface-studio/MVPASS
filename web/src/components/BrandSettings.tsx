import { useState, type FormEvent } from "react";
import { Check, ImagePlus, RotateCcw, Trash2 } from "lucide-react";
import { errorText, request, useResource } from "@/lib/api";
import { colorPattern, prepareLogo, type Branding } from "@/lib/branding";
import type { Customer, WorkspaceProps } from "./operator/options";
import { Brand, Loading } from "./Shared";
import { OrganizationBrand } from "./OrganizationBrand";

const swatches=[
  ["#1747D5","파랑"],["#7444CE","보라"],["#B83470","자주"],["#C34620","주황"],
  ["#087553","초록"],["#04798B","청록"],["#293449","남색"],
] as const;

type Props=WorkspaceProps & {org:Customer; onSaved:(text:string)=>void};
export function OperatorBrandSettings(props:Props) {
  const path="/organizations/"+props.org.id+"/branding";
  const {data,error}=useResource<Branding>(path,props.revision,0,"platform");
  return data?<BrandSettings {...props} key={data.revision} path={path} branding={data}/>:<Loading error={error}/>;
}

function BrandSettings({user,org,branding,path,onSaved}:Props & {branding:Branding;path:string}) {
  const name=org.name;
  const [saved,snapshot]=useState(branding);
  const [logo,select]=useState(saved.logo);
  const [accent,choose]=useState(saved.accent);
  const [error,fail]=useState("");
  const [busy,pending]=useState(false);
  const valid=accent===null||colorPattern.test(accent);
  const dirty=logo!==saved.logo||accent!==saved.accent;
  const draft={...saved,logo,accent:valid?accent:saved.accent};
  function reset(value:Branding) {
    select(value.logo);choose(value.accent);fail("");
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!valid||busy||!dirty)return;
    pending(true);fail("");
    try {
      const update=await request<Branding>(path,"PUT",{
        org_revision:org.revision,
        revision:saved.revision,accent,...(logo===saved.logo?{}:{logo}),
      },user.csrf,undefined,"platform");
      snapshot(update);reset(update);
      onSaved(name+" 로고와 강조색을 저장했습니다.");
    }catch(err){fail(errorText(err));}
    finally{pending(false);}
  }
  return <div className="brand-layout">
    <form onSubmit={submit} className="surface brand-editor">
      <fieldset disabled={busy}>
        <legend>기관 로고</legend>
        <p>회원 웹과 관리자 웹, 연결된 키오스크에 표시됩니다. 투명 배경에 가로로 긴 로고를 권장합니다.</p>
        <div className="logo-row">
          <label className="btn file-choice"><ImagePlus/>{logo?"로고 교체":"로고 등록"}
            <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="로고 파일" onChange={async e=>{
              const file=e.currentTarget.files?.[0];e.currentTarget.value="";
              if(!file)return;
              pending(true);fail("");
              try{select(await prepareLogo(file));}
              catch(err){fail(errorText(err));}finally{pending(false);}
            }}/>
          </label>
          {logo&&<button type="button" className="btn" onClick={()=>select(null)}><Trash2/>로고 삭제</button>}
        </div>
        <small>PNG, JPG, WebP · 최대 5MB</small>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>강조색</legend>
        <p>버튼과 선택한 메뉴, 링크에 사용합니다. 글자는 읽기 편하도록 밝기에 맞춰 조정됩니다.</p>
        <div className="color-options" role="group" aria-label="추천 강조색">
          {swatches.map(([color,title])=><button type="button" key={color} aria-label={title}
            aria-pressed={accent===color} onClick={()=>choose(color)} style={{background:color}}>
            {accent===color&&<Check size={18}/>}
          </button>)}
        </div>
        <div className="logo-row">
          <input type="color" aria-label="강조색 선택" value={draft.accent??"#1747D5"} onChange={e=>choose(e.target.value.toUpperCase())}/>
          <input type="text" aria-label="강조색 코드" placeholder="#1747D5" maxLength={7} value={accent??""}
            aria-invalid={!valid} spellCheck={false} autoComplete="off" onChange={e=>choose(e.target.value.toUpperCase()||null)}/>
          <button type="button" className="link" onClick={()=>choose(null)} disabled={!accent}>기본색</button>
        </div>
        {!valid&&<p role="alert" className="notice error">#과 6자리 색상 코드를 입력하세요.</p>}
        {error&&<p role="alert" className="notice error">{error}</p>}
      </fieldset>
      <div className="logo-row brand-save">
        <button type="button" className="btn" disabled={!dirty||busy} onClick={()=>reset(saved)}><RotateCcw/>변경 취소</button>
        <button type="submit" className="btn primary" disabled={busy||!valid||!dirty}>변경 사항 저장</button>
      </div>
    </form>
    <aside className="brand-sample">
      <h2>미리보기</h2>
      <OrganizationBrand name={name} branding={draft}>
        <div className="surface brand-example">
          <Brand/>
          <strong>{name}</strong>
          <div><span>이용 신청</span>나의 내역</div>
          <span className="btn primary">신청하기</span>
        </div>
      </OrganizationBrand>
      <p>저장 후 웹 화면을 다시 열거나 키오스크가 서버와 연결되면 반영됩니다.</p>
    </aside>
  </div>;
}
