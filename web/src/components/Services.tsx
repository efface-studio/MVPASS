import { can, hasAttendance } from "@/lib/features";
import { LateEntry, MoveBooking, VisitReview } from "./VisitReview";
import { Picker } from "./Picker";
import { CalendarField } from "./CalendarField";
import { useEffect, useState, type FormEvent } from "react";
import { CalendarCheck, Download, Plus, Search, UserRoundCheck, X } from "lucide-react";
import { errorText, exportSheet, koreanTime, localDate, query, request, segment, stamp, textField, useResource } from "@/lib/api";
import type { Booking, Context, Filter, Page, Person, Visit } from "@/lib/types";
import { Empty, Loading, Modal, Pager, Pill } from "./Shared";

const size = 25;

function Contact({entry}: { entry: Booking | Visit }) {
  return <><b>{entry.user_name ?? "삭제된 사용자"}</b>{entry.affiliation && <small>{entry.affiliation}</small>}</>;
}

function ServiceForm({ ctx, close, booking, userId }: {
  ctx: Context; close: () => void; booking: boolean; userId?: string
}) {
  const [late,backfill] = useState(false);
  const [site,setSite] = useState(ctx.site || ctx.sites.find(s=>s.enabled)?.id || "");
  const [now] = useState(() => Math.floor(Date.now()/1000));
  const [search, enter] = useState("");
  const [term, setTerm] = useState("");
  const [user, setUser] = useState(userId ?? "");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 220);
    return () => clearTimeout(timer);
  },[search]);
  const people = useResource<Page<Person>>("/people" + query({ site_id:site, q:term, limit:50 }), ctx.revision);
  const eligible = people.data?.items.filter(p => p.enabled && p.permissions.some(x=>x.site_id === site && x.enabled)) ?? [];
  const selected = eligible.find(p => p.id === user);
  const time = selected?.permissions.find(p => p.site_id === site);
  return <Modal title={booking ? "예약 등록" : "직접 출석 확인"} close={close} save={booking ? "예약 등록" : "출석 기록"} onSave={async f => {
    if (!site || !selected || search.trim() !== term) throw new Error("사업장과 사용자를 다시 확인해 주세요.");
    const who = { site_id:site, user_id:selected.id };
    if (booking) {
      const starts = koreanTime(textField(f,"starts")), ends = koreanTime(textField(f,"ends"));
      if (!(starts < ends)) throw new Error("종료 시각은 시작 시각보다 늦어야 합니다.");
      await request("/reservations","POST",{ ...who,service:textField(f,"service"),starts,ends },ctx.session.csrf);
    } else {
      if (!f.has("confirmed")) throw new Error("본인 확인이 필요합니다.");
      await request("/visits","POST",{ ...who,confirmed:true,...(late?{moment:koreanTime(textField(f,"moment")),reason:textField(f,"reason")}:{}) },ctx.session.csrf);
    }
    close();
    ctx.refresh(booking ? "예약을 등록했습니다." : "출석을 기록했습니다.");
  }}>
    <label>사업장<Picker label="사업장" name="site_id" value={site} required onChange={value=>{setSite(value); setUser(""); enter("");}}
      options={ctx.sites.filter(s=>s.enabled).map(s=>({value:s.id,label:s.name}))}/></label>
    <div className="person-picker">
      <label>사용자 찾기<input type="search" value={search} autoComplete="off" placeholder="이름, 소속, 사용자 번호" maxLength={80}
        onChange={e=>{enter(e.target.value); setUser("");}}/></label>
      {!people.data ? <Loading shape="list" error={people.error}/> :
        <label>사용자 선택<Picker name="user_id" label="사용자 선택" required value={user} onChange={setUser}
          placeholder={eligible.length ? "사용자 선택" : "활성 사용자가 없습니다"}
          options={eligible.map(p=>({value:p.id,label:p.name+(p.affiliation?" · "+p.affiliation:"")+" · "+p.employee_no}))}/></label>}
      {people.data && people.data.total > 50 && <p>검색 결과 50명 중 활성 사용자만 표시합니다. 검색어를 더 입력해 주세요.</p>}
      {time && <p>이용 기간 {localDate(time.starts).replace("T"," ")} – {localDate(time.ends).replace("T"," ")}</p>}
    </div>
    {booking ? <>
      <label>서비스 이름<input name="service" required maxLength={80} placeholder="예: 오후 필라테스 수업"/></label>
      <label>예약 시작 (한국 시간)<CalendarField name="starts" timed label="시작 일시" required defaultValue={localDate(now)}/></label>
      <label>예약 종료 (한국 시간)<CalendarField name="ends" timed label="종료 일시" required defaultValue={localDate(now+3600)}/></label>
      <p>예약 시간에 한 번만 이용할 수 있습니다. 같은 사용자의 예약 시간은 겹칠 수 없습니다.</p>
    </> : <>
      <label key={site+user} className="check"><input type="checkbox" required name="confirmed"/>사용자의 신원을 직접 확인했습니다.</label>
      <label className="check"><input type="checkbox" checked={late} onChange={e=>backfill(e.target.checked)}/>지난 출석 입력</label>
      {late?<LateEntry now={now}/>:<p>현재 시각에 담당자 확인으로 기록됩니다. 사업장마다 하루 한 번 출석할 수 있습니다.</p>}
    </>}
  </Modal>;
}

export const confirmationMethod: Record<Visit["method"], string> = {
  kiosk_login:"키오스크 로그인", qr: "회원 QR", face: "얼굴인식", operator: "담당자 확인", local_face: "단말 얼굴인식", local_operator: "단말 직접 확인",
};

export function VisitRows({ rows, compact = false, inspect }: { rows: Visit[]; compact?: boolean; inspect?:(row:Visit)=>void }) {
  if (!rows.length) return <Empty>{compact ? "아직 출석하거나 예약을 이용한 사용자가 없습니다." : "조건에 맞는 기록이 없습니다."}</Empty>;
  return <div className="table-scroll" role="region" tabIndex={0} aria-label="출석 및 이용 기록 표">
    <table className="visits record-list"><thead><tr><th>기록 시각</th><th>사용자</th><th>구분</th><th>사업장</th><th>확인 방법</th>
      {!compact && <><th>키오스크</th><th>연결</th></>}{inspect&&<th>상세</th>}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.id}>
        <td data-label="기록 시각" className="nums"><time dateTime={new Date(row.moment*1000).toISOString()}>{stamp(row.moment,!compact)}</time>{row.voided?<small>취소됨</small>:row.late?<small>사후 입력</small>:null}</td>
        <td data-label="사용자"><Contact entry={row}/></td><td data-label="구분">{row.purpose === "attendance" ? <Pill tone="good">출석</Pill> :
          <><Pill tone="info">예약 이용</Pill>{row.service && <small>{row.service}</small>}</>}</td>
        <td data-label="사업장">{row.site_name}{compact && <small className="method">{confirmationMethod[row.method]}</small>}</td><td data-label="확인 방법">{confirmationMethod[row.method]}</td>
        {!compact && <><td data-label="키오스크">{row.device_name ?? "—"}</td><td data-label="연결">{row.mode === "online" ? "온라인" : row.method.startsWith("local_") ? "단말 동기화" : "오프라인"}</td></>}
        {inspect&&<td data-label="상세"><button className="link" onClick={()=>inspect(row)}>기록 상세</button></td>}
      </tr>)}</tbody>
    </table>
  </div>;
}

export function Visits({ ctx, filter }: { ctx: Context; filter: Filter }) {
  const [add, open] = useState(Boolean(filter.add));
  const [selected,inspect] = useState<Visit>();
  const [params,set] = useState<{q?:string;day?:string;purpose?:string;voided?:string}>({day:filter.day,purpose:filter.purpose});
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [exporting,setExporting] = useState(false);
  const criteria = { ...params,site_id:ctx.site,user_id:filter.user_id,device_id:filter.device_id };
  const data = useResource<Page<Visit>>("/visits"+query({...criteria,limit:size,offset:page*size}),ctx.revision,5000);
  const writer = ctx.session.role !== "auditor";
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    set({ q:textField(f,"q"),day:textField(f,"day"),voided:textField(f,'voided'),purpose:textField(f,"purpose") });
    setPage(0);
    setError("");
  }
  async function download() {
    setExporting(true);
    setError("");
    try { await exportSheet("/visits.xlsx"+query(criteria),"MovePass-출석이용기록.xlsx"); }
    catch (err) { setError(errorText(err)); }
    finally { setExporting(false); }
  }
  return <section className="surface">
    <div className="toolbar">
      <form className="actions wrap" onSubmit={search}>
        {filter.label && <button className="btn" type="button" onClick={()=>ctx.go("visits")}>{filter.label}<X/></button>}
        <label className="search"><Search size={16}/><input type="search" name="q" placeholder="이름, 소속, 서비스 검색" aria-label="출석 검색" maxLength={80}/></label>
        <CalendarField name="day" label="기록 날짜" defaultValue={filter.day}/>
        <Picker name="purpose" label="기록 구분" defaultValue={filter.purpose ?? ""}
          options={[{value:"",label:"모든 기록"},...(hasAttendance(ctx.session)?[{value:"attendance",label:"출석"}]:[]),...(can(ctx.session,"reservation")?[{value:"reservation",label:"예약 이용"}]:[])]}/>
        <Picker name="voided" label="집계 상태" defaultValue="" options={[{value:"",label:"정상 기록"},{value:"true",label:"취소 기록"}]}/>
        <button className="btn">조회</button>
      </form>
      {writer && <div className="actions wrap">
        {can(ctx.session,"xlsx") && <button className="btn" onClick={download} disabled={exporting}><Download/>엑셀</button>}
        {can(ctx.session,"manual") && <button className="btn primary" onClick={()=> ctx.sites.length ? open(true) : ctx.go("sites")}><UserRoundCheck/>{ctx.sites.length ? "직접 출석 확인" : "사업장 먼저 등록"}</button>}
      </div>}
    </div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {!data.data ? <Loading error={data.error}/> : <><VisitRows rows={data.data.items} inspect={inspect}/><Pager total={data.data.total} page={page} set={setPage} size={size}/></>}
    <p className="caption">한국 시간 기준 · 자동 출석과 담당자 확인을 구분해 표시합니다.</p>
    {selected&&<VisitReview ctx={ctx} row={selected} close={()=>inspect(undefined)}/>}
    {add && writer && can(ctx.session,"manual") && <ServiceForm ctx={ctx} booking={false} close={()=>open(false)} userId={filter.user_id}/>}
  </section>;
}

function state(b: Booking, now: number) {
  if (b.used_at) return ["이용 완료","good"] as const;
  if (b.canceled_at) return ["취소",""] as const;
  if (!b.user_name) return ["계정 없음","warn"] as const;
  if (b.ends <= now) return ["기간 종료",""] as const;
  if (b.starts > now) return ["이용 예정",""] as const;
  return ["이용 가능","info"] as const;
}

export function Bookings({ ctx, filter }: { ctx: Context; filter: Filter }) {
  const [q, set] = useState(filter.query ?? "");
  const [page, setPage] = useState(0);
  const [add, open] = useState(Boolean(filter.add));
  const [move,shift]=useState<{row:Booking;history:boolean}>();
  const [confirm, act] = useState<{ item:Booking; cancel:boolean }>();
  const writer = ctx.session.role !== "auditor";
  const list = useResource<Page<Booking>>("/reservations"+query({q,site_id:ctx.site,user_id:filter.user_id,booking_id:filter.booking_id,limit:size,offset:page*size}),ctx.revision,5000);
  const now = (list.updated ?? 0)/1000;
  return <section className="surface">
    <div className="toolbar">
      <form className="actions wrap" onSubmit={event=>{ event.preventDefault();set(textField(new FormData(event.currentTarget),"q"));setPage(0); }}>
        {filter.label && <button className="btn" type="button" onClick={()=>ctx.go("bookings")}>{filter.label}<X/></button>}
        <label className="search"><Search size={16}/><input type="search" name="q" placeholder="사용자 또는 서비스" defaultValue={filter.query} aria-label="예약 검색" maxLength={80}/></label>
        <button className="btn">검색</button>
      </form>
      {writer && <button className="btn primary" onClick={()=>ctx.sites.length ? open(true) : ctx.go("sites")}><Plus/>{ctx.sites.length ? "예약 등록" : "사업장 먼저 등록"}</button>}
    </div>
    {!list.data ? <Loading error={list.error}/> : !list.data.items.length ?
      <Empty>조건에 맞는 예약이 없습니다.</Empty> : <div className="table-scroll" role="region" tabIndex={0} aria-label="예약 목록">
      <table className="record-list"><thead><tr><th>예약 시간</th><th>서비스</th><th>사용자</th><th>사업장</th><th>상태</th>{writer && <th>처리</th>}</tr></thead>
        <tbody>{list.data.items.map(item=>{
          const [label,tone] = state(item,now);
          return <tr key={item.id}>
            <td data-label="예약 시간">{stamp(item.starts).slice(0,-3)}<small>{stamp(item.ends).slice(0,-3)}까지</small>{item.moved&&<button className="link" onClick={()=>shift({row:item,history:true})}>변경 내역</button>}</td>
            <td data-label="서비스"><b>{item.service}</b></td><td data-label="사용자"><Contact entry={item}/></td><td data-label="사업장">{item.site_name}</td>
            <td data-label="상태"><Pill tone={tone}>{label}</Pill>{item.used_at && <small>{stamp(item.used_at)}</small>}</td>
            {writer && <td data-label="처리">{item.used_at || item.canceled_at || now>=item.ends ? "—" : <div className="actions wrap">
              {label === "이용 가능" && <button className="link" onClick={()=>act({item,cancel:false})}><CalendarCheck/>이용 확인</button>}
              {item.user_name&&<button className="link" onClick={()=>shift({row:item,history:false})}>시간 변경</button>}
              <button className="link negative" onClick={()=>act({item,cancel:true})}>예약 취소</button>
            </div>}</td>}
          </tr>;
        })}</tbody></table>
    </div>}
    <Pager total={list.data?.total ?? 0} page={page} set={setPage} size={size}/>
    {move&&<MoveBooking ctx={ctx} {...move} close={()=>shift(undefined)}/>}
    {writer && add && <ServiceForm ctx={ctx} booking close={()=>open(false)} userId={filter.user_id}/>}
    {writer && confirm && <Modal title={confirm.cancel ? "예약 취소" : "예약 이용 확인"} close={()=>act(undefined)}
      save={confirm.cancel ? "예약 취소" : "이용 완료"} danger={confirm.cancel}
      onSave={async f=>{
        const b = confirm.item;
        if (confirm.cancel) await request("/reservations/"+segment(b.id),"DELETE",undefined,ctx.session.csrf);
        else {
          if (!f.has("confirmed")) throw new Error("본인 확인이 필요합니다.");
          await request("/visits","POST",{site_id:b.site_id,user_id:b.user_id,reservation_id:b.id,confirmed:true},ctx.session.csrf);
        }
        act(undefined);
        ctx.refresh(confirm.cancel ? "예약을 취소했습니다." : "예약 이용을 기록했습니다.");
      }}>
      <p><b>{confirm.item.user_name}</b> · {confirm.item.site_name} · {confirm.item.service}</p>
      <p>{stamp(confirm.item.starts)} – {stamp(confirm.item.ends)}</p>
      {confirm.cancel ? <p>취소한 예약은 사용할 수 없습니다.</p> :
        <label className="check"><input name="confirmed" required type="checkbox"/>본인을 확인했습니다. 이 예약을 사용 처리합니다.</label>}
    </Modal>}
  </section>;
}
