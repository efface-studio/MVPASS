import { appVersion } from "@/lib/faceApproval";
import { Picker } from "../Picker";
import { tenantLabel } from "@/lib/tenantAddress";
import { useState } from "react";
import { CloudUpload, FileUp, RefreshCw } from "lucide-react";
import { ExcelButton } from "../ExcelButton";
import { query as filters, request, useResource } from "@/lib/api";
import { ListSearch } from "../ListSearch";
import { Empty, Loading, Modal, Pager, Pill } from "../Shared";
import { updated, type WorkspaceProps } from "./options";
import { defaults, delivery, systemNames, type Overview, type Publication } from "./ota";
import { IosRegistration } from "./IosRegistration";
import { PublishUpdate } from "./PublishUpdate";

const pageSize = 20;

function DeviceList({data}:{data:Overview}) {
  const [query,search]=useState("");
  const [system,select]=useState("");
  const [status, narrow] = useState("");
  const [page, setPage] = useState(0);
  const active=new Map(data.current.filter(c=>!c.stopped_at).map(c=>[c.org_id+c.platform+c.kind,c]));
  const devices=data.organizations.flatMap(org=>org.devices.map(device=>({org,device})));
  const filtered=devices.filter(({org,device})=>
    (!status || (status==="unreported" ? !device.reported : device.online===(status==="online"))) &&
    (!system||device.system===system)&&[org.name,org.slug,tenantLabel(org.slug),device.name].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const first=filtered.filter(({device})=>!device.reported).length;
  const current=Math.min(page,Math.max(0,Math.ceil(filtered.length/pageSize)-1));
  return <>
    <div className="op-filter-row" role="search" aria-label="업데이트 대상 찾기">
      <ListSearch label="기관명 또는 기기명" placeholder="기관명 또는 기기명" value={query}
        onChange={value=>{search(value);setPage(0);}}/>
      <Picker label="운영체제 필터" value={system} onChange={value=>{select(value);setPage(0);}}
        options={[{value:"",label:"모든 운영체제"},...Object.entries(systemNames).map(([value,label])=>({value,label}))]}/>
      <Picker label="기기 연결 및 업데이트 확인" value={status} onChange={value=>{narrow(value);setPage(0);}}
        options={[{value:"",label:"전체 상태"},{value:"online",label:"온라인"},{value:"offline",label:"오프라인"},{value:"unreported",label:"확인 기록 없음"}]}/>
      {(query || system || status) && <button type="button" className="link"
        onClick={()=>{search("");select("");narrow("");setPage(0);}}>초기화</button>}
      <div className="export-actions">
        <span aria-live="polite" className="muted">{filtered.filter(x=>x.device.online).length}대 온라인 · 총 {filtered.length}대</span>
        <ExcelButton area="platform" name="업데이트 기기" path={"/ota/devices.xlsx"+filters({q:query,system,status})}/>
      </div>
    </div>
    {first>0&&<p className="ota-awaiting">아직 업데이트 확인 기록이 없는 기기가 {first}대 있습니다. 기존 버전은 기관 관리자 페이지의 설치 링크에서 OTA 지원 앱을 한 번 설치해 주세요.</p>}
    {filtered.length===0?<Empty>{devices.length?"조건에 맞는 기기가 없습니다.":"연결된 키오스크가 없습니다."}</Empty>:
    <div className="surface ota-table">
      <div aria-hidden className="ota-row ota-labels"><span>기관 · 기기</span><span>설치 버전</span><span>환영 화면</span><span>앱 업데이트</span><span>마지막 접속</span></div>
      <ul>{filtered.slice(current*pageSize,(current+1)*pageSize).map(({org,device:d})=>{
        const display=active.get(org.id+d.system+"display"), app=active.get(org.id+d.system+"app");
        return <li className="ota-row" key={org.id+d.id}>
          <div><a className="op-link" href={"#"+org.id}>{org.name}</a><small>{d.name}</small></div>
          <div>{d.platform==="ipados"?"iPadOS":d.platform==="ios"?"iOS":systemNames[d.system]}
            <small>{appVersion(d.version||d.app_version)||"버전 미확인"}{d.build?" · 빌드 "+d.build:""}</small></div>
          <div><span className="ota-caption">환영 화면</span>{delivery(display,org,d)}
            <small>{display?"#"+display.revision+" "+display.title:d.display_revision?"적용 중 #"+d.display_revision:"기본 화면"}</small></div>
          <div><span className="ota-caption">앱 업데이트</span>{delivery(app,org,d)}
            {app?.kind==="app"&&<small>#{app.revision} · {app.payload.version} ({app.payload.build})</small>}</div>
          <div><Pill tone={d.online?"good":""}>{d.online?"온라인":"오프라인"}</Pill><small>{d.last_seen?updated(d.last_seen):"접속 기록 없음"}</small></div>
        </li>;
      })}</ul>
      <Pager total={filtered.length} size={pageSize} page={current} set={setPage}/>
    </div>}
  </>;
}

export function Updates({user,revision}:WorkspaceProps) {
  const [upload,showUpload]=useState(false);
  const [refresh,again]=useState(0);
  const [form,write]=useState<Publication|null|undefined>();
  const [stop,review]=useState<{entry:Publication;revision:number}>();
  const [notice,notify]=useState("");
  const [history,choose]=useState(false);
  const [minimum,requireRevision]=useState(0);
  const {data,error}=useResource<Overview>("/ota",revision+refresh,form===undefined&&!stop&&!upload?30000:0,"platform");
  function done(message:string, committed:number) {
    // Never offer controls from the pre-mutation inventory while a new snapshot is in flight.
    requireRevision(committed);
    write(undefined);
    review(undefined);
    again(n=>n+1);
    notify(message);
    window.scrollTo(0,0);
  }
  if(!data||data.revision<minimum)return <Loading shape="list" error={error}/>;
  if(form!==undefined)return <PublishUpdate key={form?.revision??0} data={data} initial={form?.display??defaults}
    csrf={user.csrf} cancel={()=>write(undefined)} done={(message,committed)=>{choose(true);done(message,committed);}}/>;
  return <section className="ota">
    <div className="op-title">
      <div><h1>키오스크 업데이트</h1><p>기관과 운영체제별로 환영 화면과 앱을 발행하고 적용 결과를 확인하세요.</p></div>
      <div className="actions wrap">
        <button className="btn" onClick={()=>showUpload(true)}><FileUp aria-hidden/>iOS 서명본 등록</button>
        <button className="btn primary" onClick={()=>write(null)}><CloudUpload aria-hidden/>업데이트 발행</button>
      </div>
    </div>
    {upload&&<IosRegistration organizations={data.organizations} csrf={user.csrf}
      close={()=>showUpload(false)} done={message=>{showUpload(false);done(message,data.revision);}}/>}
    {notice&&<p className="op-success" role="status">{notice}</p>}
    <div className="desk-register">
    <div className="op-tools">
      <div role="group" aria-label="업데이트 보기">
        <button aria-pressed={!history} onClick={()=>choose(false)}>기기 현황</button>
        <button aria-pressed={history} onClick={()=>choose(true)}>발행 기록</button>
      </div>
      <div className="export-actions">
        {history&&<ExcelButton area="platform" name="전체 발행 기록" path="/ota/history.xlsx"/>}
        <button className="btn" onClick={()=>again(n=>n+1)}><RefreshCw aria-hidden/>새로 고침</button>
      </div>
    </div>
    {!history?<DeviceList data={data}/>:data.history.length===0?<Empty>발행한 업데이트가 없습니다.</Empty>:
    <>
      <p className="muted">최근 30건을 표시합니다. 같은 기관과 운영체제에는 종류별로 가장 최근에 발행한 내용이 적용됩니다.</p>
      <ul className="surface ota-records">{data.history.map(entry=>{
        const active=data.current.filter(c=>c.revision===entry.revision&&!c.stopped_at);
        return <li key={entry.revision}>
          <div><strong>#{entry.revision} {entry.title}</strong> <Pill tone={active.length?"good":""}>{entry.stopped_at?"중단됨":active.length?"발행 중":"교체됨"}</Pill>
            <small>{entry.kind==="app"?"앱 설치":"환영 화면"} · {entry.organizations}개 기관 · {entry.platforms.map(p=>systemNames[p]).join(", ")} · {updated(entry.created_at)}</small>
            {active.length>0&&<details><summary>현재 대상 보기</summary>
              {active.map(a=><p key={a.org_id+a.platform}>{data.organizations.find(org=>org.id===a.org_id)?.name} · {systemNames[a.platform]}
                {a.kind==="app"?" · "+a.payload.version+" ("+a.payload.build+")":""}</p>)}
            </details>}
          </div>
          <div className="actions wrap">
            {entry.display&&<button className="btn" onClick={()=>write(entry)}>설정 불러오기</button>}
            {!!active.length&&<button className="btn" onClick={()=>review({entry,revision:data.revision})}>발행 중단</button>}
          </div>
        </li>;
      })}</ul>
    </>}
    </div>
    {stop&&<Modal title="이 업데이트를 중단할까요?" close={()=>review(undefined)} danger save="발행 중단"
      onSave={async()=>{
        const result=await request<{revision:number}>("/ota/"+stop.entry.revision+"/stop","POST",{revision:stop.revision},user.csrf,undefined,"platform");
        done("발행을 중단했습니다. 이미 적용된 내용은 유지됩니다.",result.revision);
      }}>
      <strong>#{stop.entry.revision} {stop.entry.title}</strong>
      <p>새로 받는 기기와 다운로드 링크를 차단합니다. 이미 내려받은 설치 파일이나 적용된 화면은 그대로 유지됩니다.</p>
      {stop.entry.display&&<p>이전 화면으로 복구하려면 발행 기록에서 설정을 불러와 다시 발행하세요.</p>}
    </Modal>}
  </section>;
}
