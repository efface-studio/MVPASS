import { useState } from "react";
import { Download } from "lucide-react";
import { koreanTime, localDate, request, textField, useResource } from "@/lib/api";
import { can } from "@/lib/features";
import type { FormDefinition } from "@/lib/forms";
import type { Context } from "@/lib/types";
import { enabledSites } from "./ApplicationSettings";
import { CalendarField } from "./CalendarField";
import { Picker } from "./Picker";
import { Loading, Modal, Pager } from "./Shared";

type Batch = {site_id:string; starts:number; ends:number; source:string; revision:number};
type Row = {line:number; name:string; affiliation:string; employee_no:string; error:string};
type Review = {items:Row[]; valid:number; approval:string|null};
type Props = {ctx:Context; close:()=>void};
const endpoint="/people/import";

function template(columns:string[]){
  const header=columns.map(col=>'"'+col.replaceAll('"','""')+'"').join(",");
  const file=new Blob(["\uFEFF",header,"\r\n"],{type:"text/csv;charset=utf-8"});
  const a=document.createElement("a");
  a.href=URL.createObjectURL(file);
  a.download="MovePass-사용자-명단.csv";
  a.click();
  window.setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

function ReviewList({result}:{result:Review}){
  const [errorsOnly,filter]=useState(result.valid===0);
  const [page,go]=useState(0);
  const errors=result.items.length-result.valid;
  const rows=errorsOnly?result.items.filter(r=>r.error):result.items;
  const size=12;
  return <div className="directory-review">
    <div role="status">전체 {result.items.length}명 중 <strong>등록 가능 {result.valid}명</strong> · 제외 {errors}명</div>
    {!!errors && <label className="check"><input type="checkbox" checked={errorsOnly}
      onChange={e=>{filter(e.target.checked);go(0);}}/>오류 행만 보기</label>}
    <ul aria-label="일괄 등록 미리보기">{rows.slice(page*size,(page+1)*size).map(row=>
      <li key={row.line}>
        <span>{row.line}행</span>
        <div><strong>{row.name||"이름 없음"}</strong><span>{row.employee_no || "번호 없음"}{row.affiliation&&" · "+row.affiliation}</span>
          {row.error && <span className="import-reason">{row.error}</span>}
        </div>
        <span>{row.error?"제외":"등록 가능"}</span>
      </li>)}</ul>
    <Pager total={rows.length} size={size} page={page} set={go}/>
  </div>;
}

export function DirectoryImport({ctx,close}:Props){
  const sites=enabledSites(ctx);
  const [site,setSite]=useState(sites[0]?.id??"");
  const [now]=useState(()=>localDate(Date.now()/1000));
  const [snapshot,prepare]=useState<{body:Batch;result:Review}>();
  const definition=useResource<FormDefinition>(site&&can(ctx.session,"forms")?"/forms/"+site+"/signup":null,ctx.revision);
  const form=can(ctx.session,"forms")?definition.data:{fields:[],revision:0};
  const required=form?.fields.filter(q=>q.required&&q.visible)??[];
  const blocked=required.some(q=>q.kind==="check");
  const heading=sites.find(s=>s.id===site)?.name;

  async function review(values:FormData) {
    if(!form||blocked)return;
    const file=values.get("file");
    if(!(file instanceof File)||!file.size)throw Error("명단 파일을 선택해 주세요.");
    if(!/\.csv$/i.test(file.name)||file.size>98304)throw Error("96KB 이내의 CSV UTF-8 파일을 선택해 주세요.");
    const starts=koreanTime(textField(values,"starts")),ends=koreanTime(textField(values,"ends"));
    if(!(ends>starts&&ends>Date.now()/1000))throw Error("이용 종료 시각을 시작 시각과 현재 시각 이후로 지정해 주세요.");
    const source=await file.text();
    if(source.length>65536)throw Error("파일을 65,536자 이하로 나눠 주세요.");
    const body={source,site_id:site,starts,ends,revision:form.revision};
    const result=await request<Review>(endpoint,"POST",body,ctx.session.csrf);
    prepare({body,result});
  }

  if(snapshot){
    const {body,result}=snapshot;
    async function apply(){
      const {created}=await request<{created:number}>(endpoint,"POST",{...body,approval:result.approval},ctx.session.csrf);
      close();
      ctx.refresh(created+"명을 등록했습니다. 권한 설정에서 사업장 이용을 허용해 주세요.");
    }
    return <Modal key="review" title="등록할 명단 확인" close={close}
      extra={<button type="button" className="link" onClick={()=>prepare(undefined)}>다시 선택</button>}
      save={result.valid+"명 등록"} onSave={result.approval?apply:undefined}>
      <div className="directory-notes"><strong>{sites.find(s=>s.id===body.site_id)?.name}</strong>
        <p>{localDate(body.starts).replace("T"," ")} – {localDate(body.ends).replace("T"," ")} (한국 시간)</p>
        <p>등록 후 사업장 이용은 중지 상태입니다. 기존 사용자 정보는 유지됩니다.</p>
      </div>
      <ReviewList result={result}/>
    </Modal>;
  }
  return <Modal key="select" title="사용자 일괄 등록" save="명단 미리보기" close={close}
    onSave={form&&!blocked?review:undefined}>
    <label>사업장<Picker label="등록 사업장" options={sites.map(s=>({value:s.id,label:s.name}))} value={site} onChange={setSite}/></label>
    {!form?<Loading shape="form" error={definition.error}/> : blocked ?
      <p className="notice">{heading}의 회원가입 양식에 필수 확인란이 있습니다. 본인 확인을 위해 사용자를 개별 등록해 주세요.</p>:<>
      <div className="directory-notes">
        <button className="link" type="button" onClick={()=>template(["사용자 번호","이름","소속",...required.map(q=>"필수 · "+q.label)])}>
          <Download size={16} aria-hidden/> CSV 양식 받기
        </button>
        <p>사용자 번호와 이름은 필수입니다. 번호 맨 앞의 0을 유지하려면 Excel에서 번호 열을 텍스트로 지정하세요.</p>
        {required.map(q=><p key={q.key}><strong>{q.label}</strong> {q.kind==="select"?q.options.join(" · "):q.hint}</p>)}
      </div>
      <label>명단 파일<input type="file" name="file" accept=".csv,text/csv"/>
        <small>CSV UTF-8 · 최대 500명, 96KB</small>
      </label>
      <div className="directory-period">
        <label>이용 시작 (한국 시간)<CalendarField timed name="starts" label="이용 시작" defaultValue={now} required/></label>
        <label>이용 종료 (한국 시간)<CalendarField timed name="ends" label="이용 종료" required/></label>
      </div>
      <p>사업장 이용은 등록 후 권한 설정에서 허용하세요. 회원 로그인 계정, 얼굴 정보, 출입 권한은 자동으로 등록되지 않습니다.</p>
    </>}
  </Modal>;
}
