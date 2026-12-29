import "./account-access.css";
import PasswordField from "./member/PasswordField";
import { DirectoryImport } from "./DirectoryImport";
import { canExport, ExcelButton } from "./ExcelButton";
import { pickedQuery, SelectPage } from "./desk/PageSelection";
import { AccountFields, AccountSaved, readAccount, type KioskReceipt } from "./KioskAccount";
import { CallHistory } from "./StaffCalls";
import { AppDownloads } from "./AppDownloads";
import { Memberships } from "./Memberships";
import { FormEditor, SignupAnswers } from "./QuestionEditor";
import { FormNotice, QuestionFields } from "./QuestionFields";
import { readAnswers, type FormDefinition } from "@/lib/forms";
import { enabledSites } from "./ApplicationSettings";
import { allowed, can } from "@/lib/features";
import { Picker } from "./Picker";
import { CalendarField } from "./CalendarField";
import { useEffect, useState } from "react";
import { ChevronRight, Plus, Search } from "lucide-react";
import { z } from "zod";
import { koreanTime, localDate, query, request, segment, stamp, textField, useResource } from "@/lib/api";
import type { Context, Device, Filter, Model, Page, Person, Site } from "@/lib/types";
import { deviceStatus } from "@/lib/deviceStatus";
import { commands, devicePlatforms, purposes, type Command } from "./devices/options";
import { DeviceTable } from "./devices/DeviceTable";
import { FaceRegistration, PersonDetails, type PersonAction } from "./PersonDetails";
import { DeviceDetails } from "./devices/DeviceDetails";
import { Empty, Loading, Modal, Pager, Pill, Secret } from "./Shared";

const label = z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u);
const code = z.string().regex(/^[a-zA-Z0-9._-]{1,64}$/);
function checked(form: FormData, key: string) {
  const result = label.safeParse(textField(form,key));
  if (!result.success) throw new Error("입력 항목을 확인해 주세요.");
  return result.data;
}
function signed(form: FormData) {
  try {
    return z.object({payload:z.string().min(1),signature:z.string().min(1)}).strict().parse(JSON.parse(textField(form,"approval")));
  } catch { throw new Error("서명된 승인서 JSON의 payload와 signature를 확인하세요."); }
}

function ApprovalInput() {
  return <><p>독립 검증 기관에서 발급한 서명된 승인서를 붙여 넣으세요. 비밀 키는 입력하지 마세요.</p>
    <label>승인서 JSON<textarea rows={6} required name="approval" maxLength={65000}/></label></>;
}

function SiteInput({ ctx, initial, change }: { ctx: Context; initial?: string; change?: (value:string) => void }) {
  return <label>사업장<Picker label="사업장" required name="site_id" defaultValue={initial || ctx.site || ctx.sites[0]?.id} onChange={change}
      options={ctx.sites.map(s=>({value:s.id,label:s.name}))}/></label>;
}

function State({ current }: { current: boolean }) { return <Pill tone={current ? "good" : ""}>{current ? "활성" : "중지"}</Pill>; }

export function Sites({ ctx, focus, panel }: { ctx: Context; focus?: string; panel?: Filter["sitePanel"] }) {
  const owner = ctx.session.role === "owner";
  const canAdd = owner && (!ctx.sites.length || can(ctx.session,"multi"));
  const canApprove = owner && can(ctx.session,"face");
  const [edit, setEdit] = useState<Site | "new" | "approve" | null>(
    panel==="new" && canAdd ? "new" : panel==="approve" && canApprove ? "approve" : null);
  const [remove, setRemove] = useState<Site>();
  const models = useResource<Model[]>(can(ctx.session,"face")?"/models":null,ctx.revision);
  const rows = ctx.sites.filter(x => (!ctx.site || x.id === ctx.site) && (!focus || x.id === focus));
  const current = edit && typeof edit === "object" ? edit : undefined;
  const csrf = ctx.session.csrf;
  return <section className="surface">
    <div className="toolbar">
      <div className="actions wrap">
        <span>사업장 {rows.length}곳</span>
        {focus && <button className="link" onClick={()=>ctx.go("sites")}>목록으로</button>}
      </div>
      <div className="export-actions compact-actions">
        <ExcelButton ctx={ctx} group="sites" name="사업장" rows={rows}/>
        {owner && canApprove && <button className="btn" onClick={() => setEdit("approve")}>모델 등록</button>}
        {owner && canAdd && <button className="btn primary" onClick={() => setEdit("new")}><Plus/>사업장 등록</button>}
      </div>
    </div>
    {rows.length > 0 ? <div className="table-scroll" role="region" tabIndex={0} aria-label="사업장 표"><table className="record-list">
      <thead><tr><th>사업장</th>{can(ctx.session,"people") && <th>사용자</th>}{can(ctx.session,"kiosk") && <th>단말</th>}{can(ctx.session,"offline") && <th>오프라인 허용</th>}{can(ctx.session,"face") && <th>적용 모델</th>}<th>상태</th><th>관리</th></tr></thead>
      <tbody>{rows.map(s => <tr key={s.id}><td data-label="사업장"><b>{s.name}</b><small>{s.location || "위치 미입력"}</small></td>
        {can(ctx.session,"people") && <td data-label="사용자"><button className="link" onClick={() => { ctx.changeSite(s.id); ctx.go("people"); }}>{s.people_count}명</button></td>}
        {can(ctx.session,"kiosk") && <td data-label="단말"><button className="link" onClick={() => { ctx.changeSite(s.id); ctx.go("devices"); }}>{s.device_count}대</button></td>}
        {can(ctx.session,"offline") && <td data-label="오프라인 허용">{s.offline_seconds ? s.offline_seconds / 60 + "분" : "차단"}</td>}{can(ctx.session,"face") && <td data-label="적용 모델">{s.model_version ?? "미지정"}</td>}
        <td data-label="상태"><State current={s.enabled} /></td><td data-label="관리"><div className="actions">{owner ? <>
          <button className="link" onClick={() => setEdit(s)}>수정</button></> :
          can(ctx.session,"kiosk") && <button className="link" onClick={() => ctx.go("devices")}>단말 보기</button>}</div></td></tr>)}</tbody>
    </table></div> : <Empty>등록된 사업장이 없습니다.</Empty>}
    {edit === "approve" ? <Modal title="인증 모델 등록" close={() => setEdit(null)} save="서명 검증 후 등록" onSave={async f => {
      await request("/models","POST",signed(f),csrf); setEdit(null); ctx.refresh("검증된 모델을 등록했습니다.");
    }}><ApprovalInput /></Modal> : edit && <Modal title={current ? "사업장 설정" : "사업장 등록"} close={() => setEdit(null)}
      extra={current && <button type="button" className="link negative remove-site" onClick={() => setRemove(current)}>사업장 삭제</button>}
      onSave={async f => {
      const data = { name:checked(f,"name"), location:textField(f,"location"), enabled:f.has("enabled"),
        offline_seconds:Number(f.get("minutes"))*60, model_version:textField(f,"version") || null };
      await request(current ? "/sites/"+segment(current.id) : "/sites", current ? "PUT" : "POST",data,csrf);
      setEdit(null); if (!current) ctx.changeSite(""); ctx.refresh("사업장 정보를 저장했습니다.");
    }}>
      <label>사업장 이름<input name="name" required maxLength={80} defaultValue={current?.name} /></label>
      <label>위치<input name="location" defaultValue={current?.location} maxLength={120} /></label>
      {can(ctx.session,"face") && <label>인증 모델<Picker name="version" label="인증 모델" defaultValue={current?.model_version ?? ""}
        options={[{value:"",label:"미지정 · 자동 인증 보류"},...(models.data ?? []).filter(m=>!m.disabled).map(m=>({value:m.version,label:m.version}))]}/></label>}
      {can(ctx.session,"offline")&&<><label>오프라인 허용 시간 (분)<input type="number" name="minutes" min={0} max={1440} required defaultValue={(current?.offline_seconds ?? 0)/60}/></label>
      <p>0분이면 오프라인 인증을 차단합니다. 예약 이용은 항상 온라인에서만 가능합니다. 허용 시간이 길수록 회수된 권한이 단말에 남을 수 있습니다.</p></>}
      <label className="check"><input name="enabled" type="checkbox" defaultChecked={current?.enabled ?? true} />사업장 활성화</label>
    </Modal>}
    {remove && <Modal title="사업장 삭제" danger save="삭제" close={() => setRemove(undefined)} onSave={async () => {
      await request("/sites/"+segment(remove.id),"DELETE",undefined,csrf); setRemove(undefined); setEdit(null); ctx.changeSite(""); ctx.refresh("사업장을 삭제했습니다.");
    }}><p>{remove.name}의 소속 관계와 등록 생체정보가 삭제됩니다. 단말 폐기를 먼저 확인해야 합니다.</p></Modal>}
  </section>;
}

function Period({ start, end, enabled = true }: { start?: number; end?: number; enabled?: boolean }) {
  const [now] = useState(() => Date.now()/1000);
  return <>
    <label>이용 시작 (한국 시간)<CalendarField timed label="시작 일시" name="starts" required defaultValue={localDate(start ?? now)}/></label>
    <label>이용 종료 (한국 시간)<CalendarField timed label="종료 일시" name="ends" required defaultValue={end ? localDate(end) : undefined} /></label>
    <label className="check"><input name="access" type="checkbox" defaultChecked={enabled}/>이 사업장 이용 허용</label>
  </>;
}

function permission(f: FormData) {
  const starts = koreanTime(textField(f,"starts")), ends = koreanTime(textField(f,"ends"));
  if (!(starts < ends)) throw new Error("종료 시각은 시작 시각보다 늦어야 합니다.");
  return { starts, ends, enabled:f.has("access"), ...(f.has("physical") ? { service_only:false } : f.has("purpose_control") ? {service_only:true} : {}) };
}

interface TicketInfo { code:string; device:string; valid:number; issued:number }
async function issueTicket(path:string, device:Device, form:FormData, linking:boolean, csrf:string):Promise<TicketInfo> {
  const issued = Date.now();
  const data = await request<{ticket:string;valid_seconds:number}>(path+(linking ? "/local-ticket" : "/ticket"),"POST",{
    device_id:device.id,...(linking ? {} : {basis:"consent",share_org:form.has("share_org"),basis_ref:checked(form,"basis_ref")}),
  },csrf);
  return {code:data.ticket,device:device.name,valid:data.valid_seconds,issued};
}

function TicketReadout({ info, linking, close }:{ info:TicketInfo; linking:boolean; close:()=>void }) {
  const [seconds,setSeconds] = useState(info.valid);
  useEffect(() => {
    function tick() {
      const remaining = Math.max(0,info.valid - Math.floor((Date.now() - info.issued) / 1000));
      setSeconds(remaining);
      if (!remaining) window.clearInterval(timer);
    }
    const timer = window.setInterval(tick,1000);
    tick();
    return () => window.clearInterval(timer);
  },[info]);
  return <Modal title={linking ? "기기 연결 코드" : "얼굴 등록 코드"} close={close}>
    <p><b>{info.device}</b>에서 한 번만 사용할 수 있습니다.</p>
    {seconds > 0 ? <>
      <div className="ticket-code">
        <output aria-label="일회용 코드">{info.code.slice(0,5)} {info.code.slice(5)}</output>
        <span role="timer">남은 시간 {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}</span>
      </div>
      <p>{linking ? "출석 관리에서 같은 이름과 소속의 사용자를 선택하고 코드를 입력하세요." : "사용자 본인과 함께 단말에서 얼굴 등록을 진행하세요."}</p>
    </> : <p className="notice" role="status">유효 시간이 지났습니다. 창을 닫고 다시 발급해 주세요.</p>}
  </Modal>;
}

function MemberLoginFields() {
  const [creating, setCreating] = useState(false);
  return <section className="staff-fields" aria-label="회원 로그인 계정">
    <label>회원 아이디 (선택)
      <input name="member_login" autoComplete="off" autoCapitalize="none" spellCheck={false}
        placeholder="영문, 숫자, 마침표, 밑줄, 하이픈" maxLength={64}
        onChange={event => setCreating(event.target.value.trim().length > 0)} />
    </label>
    {creating ? <>
      <PasswordField name="member_password" label="회원 비밀번호" create/>
      <PasswordField name="member_confirmation" label="회원 비밀번호 확인" create/>
    </> : <small>아이디를 입력하면 회원 웹과 키오스크에서 로그인할 수 있어요. 비워 두면 사용자 명부에만 등록됩니다.</small>}
  </section>;
}

function newMember(form: FormData) {
  const login = textField(form, "member_login");
  if (!login) return undefined;
  if (!code.safeParse(login).success) throw new Error("회원 아이디에는 영문, 숫자, 마침표, 밑줄, 하이픈만 사용할 수 있습니다.");
  const password = String(form.get("member_password") ?? "");
  if ([...password.trim()].length < 8 || password === login || password === login.toLowerCase()) {
    throw new Error("회원 비밀번호는 아이디와 다르게 8자 이상 입력하세요.");
  }
  if (password !== form.get("member_confirmation")) throw new Error("회원 비밀번호가 일치하지 않습니다.");
  return {login, password};
}

function PersonDialog({ action, person, ctx, close, saved }: { saved: () => void; action: PersonAction; person?: Person; ctx: Context; close: () => void }) {
  const [site, setSite] = useState(ctx.site || person?.permissions[0]?.site_id || ctx.sites[0]?.id || "");
  const [ticket, setTicket] = useState<TicketInfo>();
  const linking = action === "connect";
  const memberNumber=can(ctx.session,"member_profile")&&person&&/^\d{8}$/.test(person.employee_no)&&person.permissions.some(p=>p.service_only);
  const issueMember = action === "add" && ctx.session.role === "owner" && can(ctx.session, "member");
  const custom = action==="add"&&can(ctx.session,"forms")&&!!site;
  const form = useResource<FormDefinition>(custom?"/forms/"+site+"/signup":null,ctx.revision);
  const member = person?.permissions.find(p => p.site_id === site);
  const devices = ctx.devices.filter(d => d.site_id === site && d.state === "paired" && d.local_sync === linking);
  const base = "/people/" + segment(person?.id ?? "");
  const path = base + "/sites/" + segment(site);
  const csrf = ctx.session.csrf;
  const actionNames = { add:"사용자 등록",edit:"사용자 정보 수정",permission:"사업장 이용 권한",detach:"소속 해제",ticket:"얼굴 등록 코드 발급",connect:"기존 사용자와 기기 연결",erase:"생체정보 삭제",remove:"사용자 삭제" };
  const destructive = ["detach","erase","remove"].includes(action);
  if (ticket) return <TicketReadout info={ticket} linking={linking} close={close}/>;
  return <Modal title={actionNames[action]} close={close} danger={destructive} save={destructive ? actionNames[action] : action === "ticket" || linking ? "코드 발급" : "저장"} onSave={async f => {
    if (action === "add" || action === "edit") {
      const number = textField(f,"employee_no") || (!person && "FP-" + crypto.randomUUID().replaceAll("-","").slice(0,16).toUpperCase());
      if (!number || !code.safeParse(number).success) throw new Error("사용자 번호에는 영문과 숫자, 마침표, 밑줄, 하이픈을 사용할 수 있습니다.");
      const record = {name:checked(f,"name"),affiliation:checked(f,"affiliation"),employee_no:number,enabled:f.has("enabled")};
      if (custom&&!form.data)throw Error("가입 항목을 불러온 후 다시 시도해 주세요.");
      if (action === "add") await request("/people","POST",{...record,site_id:site,permission:permission(f),form:readAnswers(f),member:issueMember ? newMember(f) : undefined},csrf);
      else await request(base,"PUT",record,csrf);
    } else if (action === "permission") {
      await request(path,"PUT",permission(f),csrf);
    } else if (action === "ticket" || linking) {
      const device = devices.find(d => d.id === textField(f,"device"));
      if (!device) throw new Error("대상 단말을 선택하세요.");
      if (linking && (!member?.enabled || !member.service_only || member.local_enrolled)) {
        throw new Error("기기에 연결할 수 있는 출석 권한을 확인해 주세요.");
      }
      setTicket(await issueTicket(path,device,f,linking,csrf)); return;
    } else {
      await request(action === "remove" ? base : path + (action === "erase" ? "/face" : ""),"DELETE",undefined,csrf);
    }
    saved(); ctx.refresh("사용자 정보를 반영했습니다.");
  }}>
    {person && <p><b>{person.name}</b> · {person.employee_no}</p>}
    {(action === "add" || action === "edit") && <>
      <label>이름<input required name="name" defaultValue={person?.name} maxLength={80} /></label>
      <label>소속<input required name="affiliation" defaultValue={person?.affiliation} placeholder="회사, 팀 또는 반" maxLength={80} /></label>
      <label>{memberNumber?"회원번호 (가입 시 발급)":"사용자 번호"}<input readOnly={memberNumber} required={Boolean(person)} placeholder="비워 두면 자동 발급" name="employee_no" defaultValue={person?.employee_no} maxLength={64} /></label>
      <label className="check"><input name="enabled" type="checkbox" defaultChecked={person?.enabled ?? true} />사용자 계정 활성화</label>
    </>}
    {action !== "edit" && action !== "remove" && <SiteInput ctx={ctx} initial={site} change={setSite}/>}
    {issueMember && <MemberLoginFields/>}
    {custom && (form.data?<><FormNotice form={form.data}/><QuestionFields form={form.data} key={"form-"+site}/></>:<Loading shape="form" error={form.error}/>)}
    {["add","permission"].includes(action) && <Period key={site} start={member?.starts} end={member?.ends} enabled={member?.enabled}/>}
    {["add","permission"].includes(action) && ctx.session.role === "owner" && <>
      <input type="hidden" name="purpose_control" value="1"/>
      {can(ctx.session,"face")&&((member && !member.service_only) || devices.some(d=>d.purpose === "access")) &&
        <label className="check" key={"physical-"+site}><input name="physical" type="checkbox" defaultChecked={member?.service_only === false}/>별도 출입 통제 단말에도 권한 부여</label>}
    </>}
    {linking && <>
      <p>소속 <b>{person?.affiliation}</b> · 같은 이름과 소속으로 기기에 등록한 출석 기록을 이 사용자 번호에 연결합니다. 얼굴 정보는 기기에 남습니다.</p>
      <label>출석 단말<Picker key={site} name="device" label="출석 단말" required placeholder="단말 선택"
        options={devices.map(d=>({value:d.id,label:d.name+" · "+deviceStatus(d)}))}/></label>
      {!devices.length && <p className="notice">이 사업장에 연결한 기기 내 인식 단말이 없습니다.</p>}
      <label className="check"><input type="checkbox" required/>이름, 소속과 사용자 번호를 본인과 확인했습니다</label>
      <small>이 사업장에서 이 사용자에게 이전에 발급한 등록·연결 코드는 만료됩니다.</small>
    </>}
    {action === "ticket" && <>
      {!member && <p className="notice">해당 사업장에 이용 권한을 먼저 등록하세요.</p>}
      <label>등록 단말<Picker name="device" label="등록 단말" required placeholder="단말 선택"
        options={devices.map(d=>({value:d.id,label:d.name+" · "+deviceStatus(d),disabled:!d.trusted_until}))}/></label>
      <p>검증된 단말에서만 등록할 수 있습니다. 재등록이 완료되면 기존 특징값은 교체됩니다.</p>
      {ctx.session.operations?.face_sharing && <input type="hidden" name="share_org" value="yes"/>}
      <p>얼굴 특징값은 서버에 암호화해 보관하고 {ctx.session.operations?.face_sharing
        ? "이 기관에서 회원에게 이용 권한이 있는 지점" : "이 지점"}의 승인된 키오스크에 동기화합니다.</p>
      <label>증빙 문서 관리 번호<input name="basis_ref" required maxLength={80}/></label>
      <label className="check"><input type="checkbox" required/>본인 확인을 마쳤고 얼굴 특징값의 수집·보관 및 위 범위의 동기화에 대해 별도 동의를 받았습니다</label>
    </>}
    {action === "erase" && member?.local_enrolled && <p className="notice">기기 연동을 해제합니다. 해당 기기가 다음에 통신하면 이 사용자의 얼굴과 로컬 기록을 삭제합니다. 서버에 이미 반영된 출석은 남습니다.</p>}
    {action === "erase" && <p>선택한 사업장의 얼굴 특징값과 등록 코드를 삭제합니다. 오프라인 단말에서는 재연결이나 권한 만료 후 차단됩니다.</p>}
    {action === "detach" && <p>선택한 사업장 소속과 얼굴 특징값을 삭제합니다. 다른 사업장 정보는 유지됩니다.</p>}
    {action === "remove" && <p>모든 사업장에서 이 사용자의 프로필, 권한과 생체정보를 삭제합니다. 이용 이력은 이름 없이 남습니다.</p>}
  </Modal>;
}

export function People({ ctx, initial = "", add, panel, focus }: {
  ctx: Context; initial?:string; add?:boolean; panel?:Filter["peoplePanel"]; focus?:string;
}) {
  const [q,setSearch] = useState(initial);
  const [draft,editSearch]=useState(initial);
  const [batch,importing]=useState(false);
  const [enabled,setEnabled]=useState("");
  const [face,setFace]=useState("");
  const [expiry,setExpiry]=useState("");
  const [account,setAccount]=useState("all");
  const [webAccounts,showAccounts]=useState(panel==="members");
  const [config,editForm]=useState(panel==="signup");
  const [answers,viewAnswers]=useState<Person>();
  const [selected,select]=useState(focus);
  const [page,setPage] = useState(0);
  const [dialog,open] = useState<{action:PersonAction;person?:Person} | undefined>(add && ctx.session.role === "owner" ? {action:"add"} : undefined);
  const size = 20;
  const showLogin = ctx.session.role === "owner" && can(ctx.session,"member");
  const criteria={q,enabled,face,expiry,site_id:ctx.site,account:showLogin ? account : undefined};
  const path="/people"+query({...criteria,limit:size,offset:page*size});
  const data = useResource<Page<Person>>(path,ctx.revision,10000);
  const selectable=canExport(ctx);
  const scope=ctx.session.org_id+path;
  const [selection,setSelection]=useState<{scope:string; ids:string[]}>({scope,ids:[]});
  if (selection.scope!==scope) setSelection({scope,ids:[]});
  const items=data.data?.items??[];
  const picked=selection.ids;
  const current=items.filter(row=>picked.includes(row.id));
  const stale=picked.length!==current.length;
  const pageCheck=selectable && <SelectPage total={items.length} selected={current.length}
    change={on=>setSelection({scope,ids:on?items.map(row=>row.id):[]})}/>;
  function toggle(id:string) {
    setSelection(prev=>({scope,ids:prev.ids.includes(id)?prev.ids.filter(key=>key!==id):[...prev.ids,id]}));
  }
  const details = data.data?.items.find(p=>p.id===selected);
  const owner = ctx.session.role === "owner", writer = ctx.session.role !== "auditor";
  const active = enabledSites(ctx).length>0;
  const accounts = owner && can(ctx.session,"member") && active;
  const settings = writer && can(ctx.session,"forms") && active;
  return <section className="people-list"><div className="list-tools">
    <form className="actions" onSubmit={e => { e.preventDefault(); setSearch(textField(new FormData(e.currentTarget),"q")); setPage(0); }}>
      <label className="search"><Search size={16}/><input type="search" name="q" placeholder={showLogin ? "이름, 소속, 번호, 아이디" : "이름, 소속, 사용자 번호"} aria-label="사용자 검색" value={draft} onChange={e=>editSearch(e.target.value)} maxLength={80}/></label><button className="btn">검색</button>
    </form>
    <div className="list-buttons">
      <ExcelButton ctx={ctx} name={picked.length?"선택 사용자":"사용자"}
        selectionLabel={picked.length?picked.length+"명 선택":undefined}
        disabled={!items.length || stale}
        path={"/people"+query({...criteria,excel:"true"})+pickedQuery(picked)}/>
      {owner&&active&&<button type="button" className="btn" aria-haspopup="dialog" onClick={()=>importing(true)}>일괄 등록</button>}
      {accounts&&<button className="btn" onClick={()=>showAccounts(true)}>회원 웹 관리</button>}
      {settings&&<button className="btn" onClick={()=>editForm(true)}>회원가입 항목 설정</button>}
      {owner && <button className="btn primary" onClick={() => ctx.sites.length ? open({action:"add"}) : ctx.go("sites")}><Plus/>{ctx.sites.length ? "사용자 등록" : "사업장 먼저 등록"}</button>}
    </div>
  </div>
    <div className="directory-filters" role="group" aria-label="사용자 필터">
      <Picker label="계정 상태" value={enabled} onChange={value=>{setEnabled(value);setPage(0);}}
        options={[{value:"",label:"모든 계정"},{value:"true",label:"활성 계정"},{value:"false",label:"중지 계정"}]}/>
      {can(ctx.session,"face") && <Picker label="얼굴 등록 상태" value={face} onChange={value=>{setFace(value);setPage(0);}}
        options={[{value:"",label:"얼굴 등록 전체"},{value:"registered",label:"사업장 등록"},
          ...(ctx.session.operations?.face_sharing?[{value:"shared",label:"다른 사업장 공유"}]:[]),
          {value:"local",label:"기기 내 등록"},{value:"none",label:"얼굴 미등록"}]}/>}
      {showLogin && <Picker label="회원 아이디 연결" value={account} onChange={value=>{setAccount(value);setPage(0);}}
        options={[{value:"all",label:"회원 아이디 전체"},{value:"linked",label:"아이디 연결"},{value:"unlinked",label:"아이디 미연결"}]}/>}
      <Picker label="이용 기간" value={expiry} onChange={value=>{setExpiry(value);setPage(0);}}
        options={[{value:"",label:"이용 기간 전체"},{value:"expired",label:"기간 만료"},
          {value:"week",label:"7일 내 만료"},{value:"days30",label:"30일 내 만료"},{value:"month",label:"이번 달 만료"}]}/>
      {(enabled || face || expiry || q || account!=="all") && <button className="link" type="button" onClick={()=>{
        editSearch("");setSearch("");setEnabled("");setFace("");setExpiry("");setAccount("all");setPage(0);
      }}>초기화</button>}
      {data.data && <div className="people-summary">
        {picked.length>0 && <button className="desk-clear" type="button"
          onClick={()=>setSelection({scope,ids:[]})}>{picked.length}명 선택 해제</button>}
        <span className="list-count" role="status">총 <b>{data.data.total.toLocaleString()}명</b>
          {picked.length>0 && <span className="sr-only"> 중 {picked.length}명 선택</span>}
        </span>
      </div>}
    </div>
    {data.data && stale && <p role="alert" className="selection-notice">목록이 변경됐습니다. 선택을 해제하고 다시 선택해 주세요.</p>}
    <div className="surface">
    {!data.data ? <Loading error={data.error}/> : !data.data.items.length ? <Empty>조건에 맞는 사용자가 없습니다.</Empty> :
      <div className="table-scroll" role="region" tabIndex={0} aria-label="사용자 표">
      {selectable && <label className="people-mobile-select">{pageCheck}현재 페이지 전체 선택</label>}
      <table className="record-list"><thead><tr>
        <th scope="col">{selectable?<label className="people-select">{pageCheck}사용자</label>:"사용자"}</th><th>소속</th><th>사업장</th>{can(ctx.session,"face") && <th>얼굴 등록</th>}<th>상태</th><th>관리</th>
      </tr></thead><tbody>{data.data.items.map(person => {
        const memberships = person.permissions.filter(p => !ctx.site || p.site_id === ctx.site);
        const checked=picked.includes(person.id);
        const identity=<span><b>{person.name}</b><small>{person.employee_no}</small>
          {person.web_login && <small>아이디 {person.web_login}</small>}</span>;
        return <tr key={person.id} data-picked={selectable?checked:undefined} onClick={event=>{
          if (!(event.target instanceof Element) || event.target.closest("label,input,button,select,a") || window.getSelection()?.toString()) return;
          if (ctx.session.platform) select(person.id);
          else if (selectable) toggle(person.id);
        }}>
          <td data-label="사용자"><div className="people-select">
            {selectable&&<label><input className="row-select" type="checkbox" checked={checked} onChange={()=>toggle(person.id)}
              aria-label={person.name+" "+person.employee_no+" 선택"}/></label>}
            <button type="button" className="person-identity" aria-haspopup="dialog" onClick={()=>select(person.id)}>{identity}</button>
          </div></td><td data-label="소속">{person.affiliation || "—"}</td>
          <td data-label="사업장">{memberships.length ? memberships.map(p => <span className="member" key={p.site_id}>{p.site_name}{!p.enabled && " · 이용 중지"}{expiry && <small>{localDate(p.ends).replace("T"," ")} 종료</small>}</span>) : "소속 없음"}</td>
          {can(ctx.session,"face") && <td data-label="얼굴 등록"><FaceRegistration memberships={memberships}/></td>}
          <td data-label="상태"><State current={person.enabled}/></td>
          <td data-label="관리"><div className="actions">
            {allowed(ctx.session,"visits") && <button type="button" className="link" onClick={()=>ctx.go("visits",{user_id:person.id,label:person.name})}>이력</button>}
            <button type="button" className="btn mini" aria-label={person.name+" 관리"} aria-haspopup="dialog"
              onClick={()=>select(person.id)}>관리<ChevronRight aria-hidden/></button>
          </div></td>
        </tr>;
      })}</tbody></table></div>}
    <Pager total={data.data?.total ?? 0} size={size} page={page} set={setPage}/>
    </div>
    {owner&&active&&batch&&<DirectoryImport ctx={ctx} close={()=>importing(false)}/>}
    {accounts&&webAccounts&&<Memberships ctx={ctx} close={()=>showAccounts(false)}/>}
    {settings&&config&&<FormEditor ctx={ctx} kind="signup" close={()=>editForm(false)}/>}
    {details && <PersonDetails ctx={ctx} person={details} close={()=>select(undefined)}
      command={action=>open({action,person:details})} answers={()=>viewAnswers(details)}/>}
    {answers&&<SignupAnswers ctx={ctx} person={answers} close={()=>viewAnswers(undefined)}/>}
    {dialog && <PersonDialog {...dialog} ctx={ctx} close={()=>open(undefined)}
      saved={()=>{open(undefined);select(undefined);}}/>}
  </section>;
}

function DeviceOptions({ctx}:{ctx:Context}) {
  const [platform,choose]=useState("android");
  const windows=platform==="windows";
  const modes=Object.entries(purposes).filter(([key])=>{
    if(windows)return key==="attendance";
    if(key==="access")return can(ctx.session,"face");
    return key!=="reservation"||can(ctx.session,"reservation");
  });
  return <>
    <label>운영체제<Picker name="platform" label="운영체제" value={platform} onChange={choose}
      options={Object.entries(devicePlatforms).map(([value,label])=>({value,label}))}/></label>
    <label>용도<Picker key={windows?"windows":"mobile"} name="purpose" label="용도"
      options={modes.map(([value,label])=>({value,label}))}/></label>
    {windows&&<p className="notice">Windows 10 이상 64비트(x64) 단말에서 온라인 QR 출석, 회원 로그인과 현장 접수를 이용합니다. 얼굴인식과 출입 통제는 지원하지 않습니다.</p>}
  </>;
}

export function Devices({ ctx, focus, add }: { ctx: Context; focus?:string; add?:boolean }) {
  const [target,set] = useState<"add" | Device | undefined>(()=>add && ctx.session.role !== "auditor" ? "add" : ctx.devices.find(d=>d.id===focus));
  const dialog = target && target !== "add" ? ctx.devices.find(d=>d.id===target.id) ?? target : target;
  const [cmd,command] = useState<Command>();
  const [legacy, setLegacy] = useState(false);
  const [saved, setSaved] = useState<{login:string;connected:boolean}>();
  const [connection,show] = useState("");
  const [issued, showKey] = useState<{key:string;expires_at:number;valid_until:number}>();
  const writer = ctx.session.role !== "auditor";
  function close() { set(undefined); command(undefined); show(""); showKey(undefined); setSaved(undefined); setLegacy(false); }
  function accountSaved(receipt: KioskReceipt, connected = false) {
    setSaved({login:receipt.kiosk_login,connected});
    ctx.refresh("키오스크 계정을 저장했습니다.");
  }
  function present(data: unknown) { show(JSON.stringify(data)); ctx.refresh("연결 정보를 발급했습니다."); }
  return <section aria-label="키오스크 관리">
    <DeviceTable ctx={ctx} inspect={set}>
      <CallHistory ctx={ctx}/>
      {writer && <>
        <AppDownloads csrf={ctx.session.csrf}/>
        <button className="btn primary" onClick={() => ctx.sites.length ? set("add") : ctx.go("sites")}><Plus/>{ctx.sites.length ? "계정 만들기" : "사업장 먼저 등록"}</button>
      </>}
    </DeviceTable>
    {saved ? <AccountSaved login={saved.login} connected={saved.connected} close={close}/> :
    issued ? <Modal key="issued" title="관리자 키 발급 완료" close={close}>
      <p>지정한 키오스크에서만 쓸 수 있습니다. 키를 전달한 뒤 이 창을 닫아 주세요.</p>
      <output className="operator-digits" aria-label="발급한 관리자 키">{issued.key}</output>
      <dl className="details"><dt>키 만료</dt><dd>{stamp(issued.expires_at)}</dd>
        {typeof dialog === "object" && dialog?.purpose !== "access" && <><dt>신규 사용자 이용 종료</dt><dd>{localDate(issued.valid_until).replace("T"," ")}</dd></>}</dl>
    </Modal> : connection ? <Modal key="connect" title="일회용 단말 연결 정보" close={close}>
      <p>{ctx.demo ? "로컬 테스트용입니다. 실제 키오스크는 HTTPS 환경에서만 연결할 수 있습니다." : "10분 이내에 관리 중인 단말에서만 입력하세요. 이 창을 닫으면 다시 볼 수 없습니다."}</p><Secret value={connection}/>
    </Modal> : dialog === "add" ? <Modal key={legacy ? "invite" : "create"} title={legacy ? "단말 등록" : "키오스크 계정 만들기"}
      close={close} save={legacy ? "연결 정보 발급" : "계정 만들기"} onSave={async f => {
        const fields = {name:checked(f,"name"),site_id:textField(f,"site_id"),platform:textField(f,"platform"),purpose:textField(f,"purpose")};
        if (legacy) present(await request("/devices","POST",fields,ctx.session.csrf));
        else accountSaved(await request<KioskReceipt>("/devices/accounts","POST",
          {...fields,account:readAccount(f,ctx.session.slug)},ctx.session.csrf));
      }}>
      <label>단말 이름<input name="name" placeholder="예시  1층 안내데스크" maxLength={80} required/></label>
      <SiteInput ctx={ctx}/>
      <div className="kiosk-options"><DeviceOptions ctx={ctx}/></div>
      {!legacy && <AccountFields slug={ctx.session.slug}/>}
      <div className="kiosk-setup">
        <p>{legacy ? "이전 버전 앱은 일회용 연결 정보로 등록할 수 있어요." : "앱에서 처음 로그인한 기기 한 대가 이 계정에 연결됩니다."}</p>
        <button type="button" className="link" onClick={()=>setLegacy(!legacy)}>
          {legacy ? "계정으로 등록" : "이전 앱용 연결 정보로 등록"}
        </button>
      </div>
    </Modal> :
    dialog && <>
      <DeviceDetails device={dialog} ctx={ctx} close={close} command={command}/>
      {cmd && <Modal key={cmd} title={commands[cmd]} close={() => command(undefined)} save={commands[cmd]}
        danger={cmd === "wipe" || cmd === "block" || cmd === "revoke" || cmd === "replace"}
        onSave={async f => {
        const base = "/devices/"+segment(dialog.id);
        if (cmd === "account" || cmd === "replace") {
          const account = readAccount(f,ctx.session.slug,dialog.kiosk_login);
          const replacing = cmd === "replace";
          const receipt = await request<KioskReceipt>(base+"/"+cmd, replacing ? "POST" : "PUT",
            replacing ? {...account,platform:textField(f,"platform")} : account,ctx.session.csrf);
          accountSaved(receipt,!replacing && dialog.state!=="new");
          return;
        }
        const operator = base+"/operator-key";
        if (cmd === "issue") {
          const key = textField(f,"operator");
          if (key && !/^[0-9]{6}$/.test(key)) throw new Error("관리자 키는 숫자 6자리입니다.");
          const end = dialog.purpose === "access" ? Math.floor(Date.now()/1000)+86400 : koreanTime(textField(f,"valid_until"));
          if (!(end>Date.now()/1000)) throw new Error("신규 사용자의 이용 종료 시각을 확인해 주세요.");
          const data = await request<{key:string;expires_at:number;valid_until:number}>(operator,"POST",
            {key:key || undefined, valid_until:end, lifetime_minutes:Number(f.get("duration"))},ctx.session.csrf);
          showKey(data); ctx.refresh("단말용 관리자 키를 발급했습니다."); return;
        }
        if (cmd === "revoke") {
          await request(operator,"DELETE",undefined,ctx.session.csrf); close(); ctx.refresh("키를 회수했습니다."); return;
        }
        const action = cmd === "integrity" ? "integrity" : "command";
        const data = await request("/devices/"+segment(dialog.id)+"/"+action,"POST",cmd === "integrity" ? signed(f) : {command:cmd},ctx.session.csrf);
        if (cmd === "reissue") present(data); else { close(); ctx.refresh("단말 설정을 반영했습니다."); }
      }}>
      <p>{dialog.site_name} · {dialog.name} · {deviceStatus(dialog)}</p>
      {cmd === "account" || cmd === "replace" ? <>
        {cmd === "replace" && <label>새 기기 운영체제<Picker label="새 기기 운영체제" name="platform" required defaultValue={dialog.platform}
          options={Object.entries(devicePlatforms).filter(([value])=>value!=="windows"||dialog.purpose==="attendance").map(([value,label])=>({value,label}))}/></label>}
        <AccountFields slug={ctx.session.slug} current={dialog.kiosk_login}/>
        {cmd === "replace" ? <>
          <p className="notice">기존 단말의 서버 연결을 해제합니다. 다음 통신 때 기존 단말에 남은 명단과 미전송 기록이 삭제됩니다. 서버에 저장된 기록은 유지됩니다.</p>
          <label className="check"><input type="checkbox" required/>기존 단말의 전송 상태와 교체 대상을 확인했습니다.</label>
        </> : <p>{dialog.state==="new" ? "이전에 발급한 연결 정보와 비밀번호는 만료됩니다." :
          "현재 기기의 연결 상태는 유지됩니다. 새 단말로 옮길 때는 기기 교체를 선택하세요."}</p>}
      </> : cmd === "issue" ? <>
        <label>관리자 키<input name="operator" type="password" autoComplete="new-password" pattern="[0-9]{6}" inputMode="numeric" maxLength={6} placeholder="숫자 6자리 · 비우면 자동 발급"/></label>
        <label>키 유효 시간<Picker name="duration" label="키 유효 시간" defaultValue="60" options={[
          {value:"15",label:"15분"},{value:"60",label:"1시간"},{value:"480",label:"8시간"},{value:"1440",label:"24시간"}]}/></label>
        {dialog.purpose !== "access" && <label>신규 사용자 이용 종료 (한국 시간)<CalendarField timed label="신규 사용자 이용 종료" name="valid_until" required/></label>}
        <p>이 단말에서 설정을 열고 관리자 키를 입력하세요. 인증 후 3분 동안 기기를 점검할 수 있습니다.</p>
        <p>발급하면 기존 키와 이전 인증이 만료됩니다. 숫자를 5회 틀리면 잠깁니다.</p>
      </> : cmd === "revoke" ? <p>발급한 키와 대기 중인 신규 사용자 등록 승인이 무효가 됩니다.</p> : cmd === "integrity" ? <ApprovalInput /> : cmd === "wipe" ? <><p>{dialog.local_sync ? "다음 통신에서 이 사업장과 연동된 사용자와 얼굴 정보, 미전송 출석 기록을 단말에서 삭제합니다. 기기 전용으로 등록한 사용자와 서버의 기존 기록은 유지됩니다." : "이 작업은 되돌릴 수 없습니다. 연결된 단말은 다음 통신에서 로컬 명단과 미전송 기록, 키를 폐기합니다."}</p>
        <label className="check"><input type="checkbox" required/>대상과 미전송 기록 유실 가능성을 확인했습니다.</label></> :
        <p>{cmd === "reissue" ? "기존 연결 정보는 무효가 됩니다." : dialog.local_sync ? "다음 통신 시 단말에 반영됩니다." : "상태 변경 후에는 단말 무결성을 다시 검증해야 합니다."}</p>}
      </Modal>}
    </>}
  </section>;
}
