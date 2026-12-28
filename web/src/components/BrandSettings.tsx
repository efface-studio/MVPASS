import { useState, type FormEvent } from "react";
import {
  ArrowRight, Building2, Check, ChevronRight, CircleHelp, Eye, ImagePlus, LayoutDashboard,
  RotateCcw, Settings, Trash2, UploadCloud,
} from "lucide-react";
import { errorText, request, useResource } from "@/lib/api";
import { colorPattern, prepareLogo, type Branding } from "@/lib/branding";
import type { Customer, WorkspaceProps } from "./operator/options";
import { Brand, Loading } from "./Shared";
import { OrganizationBrand } from "./OrganizationBrand";

const swatches=[
  ["#1747D5","파랑"],["#7444CE","보라"],["#B83470","자주"],["#C34620","주황"],
  ["#087553","초록"],["#04798B","청록"],["#293449","남색"],
] as const;

const previews = ["회원 웹", "관리자 웹", "키오스크"] as const;
type Preview = typeof previews[number];

function BrandPreview({ org, draft }: { org: Customer; draft: Branding }) {
  const [screen, show] = useState<Preview>("회원 웹");
  const kiosk = screen === "키오스크";
  const admin = screen === "관리자 웹";
  const enabled = admin || org.features.includes(kiosk ? "kiosk" : "member");
  return <aside className="brand-sample" aria-label="브랜드 미리보기">
    <div role="group" aria-label="미리보기 화면">
      {previews.map(name => <button type="button" key={name} aria-pressed={screen === name}
        onClick={() => show(name)}>{name}</button>)}
    </div>
    <OrganizationBrand name={org.name} branding={draft}>
      <div className="brand-stage">
        <div className={"brand-example " + (kiosk ? "be-kiosk" : admin ? "be-admin" : "be-member")}
          role="img" aria-label={org.name + " " + screen + " 로고와 강조색 적용 예시"}>
          <div className="be-head"><Brand/>{kiosk ? <Settings aria-hidden/> : admin ?
            <span>기관 관리자</span> : <CircleHelp aria-hidden/>}</div>
          {kiosk ? <>
            <strong>{org.name}에<br/>방문하신 것을 환영합니다!</strong>
            <span className="btn primary">시작하기<ArrowRight aria-hidden/></span>
          </> : admin ? <div className="be-inside">
            <div><b><LayoutDashboard/>운영 현황</b><span>사업장</span><span>사용자</span></div>
            <div><strong>{org.name}</strong>
              <div className="be-command"><b>사업장</b><span className="btn primary">사업장 등록</span></div>
              <div className="be-work"><Building2/><span>본점</span><ChevronRight/></div>
            </div>
          </div> : <>
            <strong>{org.name}<span>회원 로그인</span></strong>
            <div className="be-fields"><span>아이디</span><span>비밀번호<Eye/></span></div>
            <span className="btn primary">로그인</span>
            <small>아이디 찾기<i/>비밀번호 재설정</small>
          </>}
        </div>
      </div>
    </OrganizationBrand>
    <p aria-live="polite">{enabled ? screen + " 적용 예시입니다." : screen + "은 이 기관에서 사용하지 않는 기능입니다."}</p>
  </aside>;
}

type Props=WorkspaceProps & {org:Customer; onSaved:(text:string)=>void};
export function OperatorBrandSettings(props:Props) {
  const path="/organizations/"+props.org.id+"/branding";
  const {data,error}=useResource<Branding>(path,props.revision,0,"platform");
  return data?<BrandSettings {...props} key={data.revision} path={path} branding={data}/>:<Loading shape="branding" error={error}/>;
}

function BrandSettings({user,org,branding,path,onSaved}:Props & {branding:Branding;path:string}) {
  const name=org.name;
  const [saved,snapshot]=useState(branding);
  const [logo,select]=useState(saved.logo);
  const [accent,choose]=useState(saved.accent);
  const [error,fail]=useState("");
  const [busy,pending]=useState(false);
  const [dragging, setDragging] = useState(false);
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
  async function upload(file?: File) {
    if (!file || busy) return;
    pending(true); fail("");
    try { select(await prepareLogo(file)); }
    catch (err) { fail(errorText(err)); }
    finally { pending(false); }
  }
  const fill = draft.accent ?? "#1747D5";
  return <div className="brand-layout">
    <form onSubmit={submit} className="brand-editor">
      <fieldset disabled={busy}>
        <legend>기관 로고</legend>
        <p>투명 배경의 가로형 로고를 권장합니다.</p>
        <div className="logo-box" data-dragging={dragging}
          onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true); }}
          onDragLeave={event => {
            if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragging(false);
          }}
          onDrop={event => {
            event.preventDefault(); setDragging(false);
            if (event.dataTransfer.files.length > 1) fail("로고 파일을 하나만 선택해 주세요.");
            else void upload(event.dataTransfer.files[0]);
          }}>
          <UploadCloud aria-hidden/>
          <div><strong>{logo ? "기관 로고 사용 중" : "기본 로고 사용 중"}</strong>
            <small>PNG, JPG, WebP · 최대 5MB</small></div>
          <div className="logo-actions">
            <label className="btn file-choice"><ImagePlus aria-hidden/>{logo ? "로고 교체" : "로고 등록"}
              <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="로고 파일" onChange={event => {
                const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
                void upload(file);
              }}/>
            </label>
            {logo && <button type="button" className="btn" onClick={() => { select(null); fail(""); }}><Trash2 aria-hidden/>로고 삭제</button>}
          </div>
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>강조색</legend>
        <p>버튼과 선택된 메뉴에 적용합니다. 글자색은 배경 밝기에 따라 조정됩니다.</p>
        <div className="accent-line">
          <div className="accent-code">
            <input type="color" aria-label="강조색 선택" value={fill} onChange={e=>choose(e.target.value.toUpperCase())}/>
            <input type="text" aria-label="강조색 코드" placeholder="#1747D5" maxLength={7} value={accent??""}
              aria-invalid={!valid} aria-describedby={!valid?"bad-accent":undefined} spellCheck={false} autoComplete="off"
              onChange={e=>choose(e.target.value.toUpperCase()||null)}/>
          </div>
          <button type="button" className="link" onClick={()=>choose(null)} disabled={!accent}><RotateCcw aria-hidden/>기본색</button>
        </div>
        <div className="color-options" role="group" aria-label="추천 강조색">
          {swatches.map(([color,title])=><button type="button" key={color} aria-label={title} title={title}
            aria-pressed={valid && fill.toUpperCase()===color} onClick={()=>choose(color)}>
            <span style={{background:color}}>{valid && fill.toUpperCase()===color && <Check aria-hidden size={17}/>}</span>
          </button>)}
        </div>
        {!valid&&<p id="bad-accent" role="alert" className="notice error">#과 6자리 색상 코드를 입력하세요.</p>}
      </fieldset>
      {error&&<p role="alert" className="notice error">{error}</p>}
      <div className="brand-save">
        <small>저장 후 웹을 다시 열거나 키오스크가 서버에 연결되면 반영됩니다.</small>
        <div>
          <button type="button" className="btn" disabled={!dirty||busy} onClick={()=>reset(saved)}>변경 취소</button>
          <button type="submit" className="btn primary" disabled={busy||!valid||!dirty}>변경 사항 저장</button>
        </div>
      </div>
    </form>
    <BrandPreview org={org} draft={draft}/>
  </div>;
}
