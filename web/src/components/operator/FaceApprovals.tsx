import { Picker } from "../Picker";
import { tenantLabel } from "@/lib/tenantAddress";
import { useRef, useState } from "react";
import { Search } from "lucide-react";
import { localDate, query, request, textField, useResource } from "@/lib/api";
import { Empty, Loading, Modal, Pager, Pill } from "../Shared";
import { updated, type Customer, type WorkspaceProps } from "./options";
import { ExcelButton } from "../ExcelButton";
import { appVersion, approvalStates, approvalReasons, approvalLabel, cameraLabels, type FaceApproval, type FaceCamera } from "@/lib/faceApproval";

type Device = FaceApproval & {
  platform: "ios" | "ipados" | "android";
  approved_camera?: FaceCamera | null;
  org_id: string; organization: string; slug: string; kiosk_code: string; site_id: string; site: string;
  device_id: string; device: string; login: string | null; app_version: string | null;
  last_seen: string | null; revision: string;
  stopped_at: number | null; can_stop: boolean;
};
type Calendar = { today: string; latest: string };
type Queue = Calendar & { items: Device[]; total: number };
type Selection = { item: Device; stop: boolean } & Calendar;
type Props = WorkspaceProps & { org?: Customer; initialStatus?: string | null; initialDevice?: string | null; onSaved: (message: string) => void };

const day = 86400000;
const presets = [
  ["30일", 30], ["90일", 90], ["180일", 180], ["1년", 1], ["3년", 3], ["5년", 5], ["10년", 10],
] as const;

// Calendar dates come from the server in Korea time. Do date-only arithmetic
// in UTC so a browser in another time zone cannot shift the selected day.
function after(start: string, days: number) {
  return new Date(Date.parse(start) + days * day).toISOString().slice(0, 10);
}
function through(start: string, length: number) {
  if (length >= 30) return after(start, length - 1);
  const date = new Date(start);
  date.setUTCFullYear(date.getUTCFullYear() + length);
  return after(date.toISOString().slice(0, 10), -1);
}
function expiry(seconds: number) {
  const value = localDate(seconds);
  return value.endsWith("T00:00") ? localDate(seconds - 1).slice(0, 10) : value.replace("T", " ");
}
function account(item: Device) {
  return item.login ? item.kiosk_code + "." + item.login : tenantLabel(item.slug) + ".mvpass.kr";
}
function appLabel(item: Device) {
  if (!item.moveface && item.reason === "connect") return "앱 연결 전";
  const version = appVersion(item.app_version);
  const platform = item.platform === "android" ? "Android" : item.platform === "ipados" ? "iPadOS" : "iOS";
  if (item.moveface) return [platform, version, "출석 미기록"].filter(Boolean).join(" · ");
  return platform + " · 무브패스" + (version ? " " + version : "");
}
function action(item: Device) {
  if (item.status === "active") return "기간 변경";
  return item.status === "pending" ? "승인" : "재승인";
}

function ApprovalDialog({ target, user, close, saved }: {
  target: Selection; user: Props["user"]; close: () => void; saved: Props["onSaved"];
}) {
  const { item, stop, today, latest } = target;
  const current = item.expires && item.can_stop ? localDate(item.expires - 1).slice(0, 10) : null;
  const renew = !stop && !!current && item.status === "active";
  const base = current && renew ? after(current, 1) : today;
  const first = current ?? through(today, 30);
  const [end, setEnd] = useState(first);
  const daysInput = useRef<HTMLInputElement>(null);
  const [manual, setManual] = useState(!!current);
  const days = end ? (Date.parse(end) - Date.parse(today)) / day + 1 : 0;
  const maxDays = (Date.parse(latest) - Date.parse(today)) / day + 1;
  const shorter = !!current && !!end && end < current;
  const label = stop ? "승인 중지" : action(item);
  const camera = stop ? item.approved_camera : item.camera;
  const rgb = !stop && camera === "rgb_challenge_v1";

  async function submit(values: FormData) {
    if (!stop && (!end || end < today || end > latest)) {
      throw new Error("오늘부터 " + latest + " 사이의 날짜를 선택하세요.");
    }
    if (renew && end === current) throw new Error("변경할 만료일을 선택하세요.");
    if (rgb && !values.has("confirmRGB")) throw new Error("동작 확인 시험 방식을 확인해 주세요.");
    const command = stop ? { action: "stop" } : {
      action: "approve", valid_through: end, ...(camera ? { camera } : {}),
    };
    await request("/face-approvals/" + item.org_id + "/" + item.device_id, "PUT",
      { ...command, site_id: item.site_id, revision: item.revision }, user.csrf, undefined, "platform");
    close();
    const details = item.organization + " · " + item.device;
    saved(stop ? details + " 기기의 승인을 중지했습니다." :
      details + " 기기를 " + end + "까지 승인했습니다. " +
      (item.moveface ? "기기에서 ‘승인 상태 확인’을 누르고 관리자 키를 입력하세요." : "무브패스에서 기기 동기화 후 관리자 메뉴의 ‘회원 얼굴 등록’을 열어 주세요."));
  }
  return <Modal title={"기기 " + label} save={stop ? "중지하기" : renew ? "변경 저장" : "승인하기"}
    danger={stop || shorter} close={close} onSave={submit}>
    <div className="approval-identity">
      <strong>{item.organization} · {item.site}</strong>
      <span>{item.device} · {account(item)}</span>
      <small>{appLabel(item)} · 기기 {item.device_id.slice(0, 8)}</small>
      {camera && <strong>{cameraLabels[camera]}</strong>}
      {!stop && item.approved_camera && item.approved_camera !== camera &&
        <small>이전 승인 방식 · {cameraLabels[item.approved_camera]}</small>}
      {!stop && <p>{item.moveface
        ? "실제 회원 등록과 얼굴 대조가 가능합니다. 출석 기록은 남지 않습니다."
        : "회원 얼굴 등록과 얼굴 출석을 허용합니다. 인증에 성공하면 출석이 기록됩니다."}</p>}
      {item.expires && <small>기존 승인 {expiry(item.expires)}까지</small>}
    </div>
    {stop ? <p>이 기기에서 얼굴 등록과 인식을 중지합니다. 기존 회원의 등록 정보는 유지되며, 다시 사용하려면 재승인이 필요합니다.</p> : <>
      {rgb && <div className="approval-camera">
        <p>일반 전면 카메라로 고개 방향과 표정을 확인하는 시험 기능입니다. 얼굴의 깊이를 측정하지 않아 사진이나 영상 재생을 구별하는 데 한계가 있습니다.</p>
        <label className="check"><input type="checkbox" name="confirmRGB" required/>동작 확인 시험 방식으로 얼굴 등록과 출석을 허용합니다.</label>
      </div>}
      <fieldset className="approval-presets">
        <legend>{renew ? "기존 만료일에서 연장" : "승인 기간 선택"}</legend>
        <div>{presets.map(([text, length]) => {
          const value = through(base, length);
          return <button key={text} className="btn" type="button" aria-pressed={!manual && end === value}
            disabled={value > latest} onClick={() => { setManual(false); setEnd(value); }}>{text}</button>;
        })}
          <button className="btn" type="button" aria-pressed={manual}
            onClick={() => { setManual(true); daysInput.current?.focus(); daysInput.current?.select(); }}>직접</button>
        </div>
      </fieldset>
      <div className="approval-dates">
        <label>오늘부터 총 일수
          <input ref={daysInput} type="number" inputMode="numeric" required min={1} max={maxDays} step={1}
            value={days > 0 ? days : ""} onChange={event => {
              setManual(true);
              const value = event.target.valueAsNumber;
              setEnd(Number.isInteger(value) && value > 0 && value <= maxDays ? after(today, value - 1) : "");
            }}/>
        </label>
        <label>만료일 직접 지정
          <input type="date" required min={today} max={latest} value={end}
            onChange={event => { setManual(true); setEnd(event.target.value); }}/>
        </label>
      </div>
      <div className="approval-summary">
        <strong aria-live="polite">{days > 0 && days <= maxDays ? end + " 23:59까지 · 한국 시간" : "만료일을 다시 선택하세요."}</strong>
        <p>오늘부터 최대 10년({latest})까지 지정할 수 있습니다. 기존 회원이 동의한 보관 기간은 바뀌지 않습니다.</p>
      </div>
      {shorter && <label className="check negative"><input type="checkbox" required/>기존 승인 기간을 단축합니다.</label>}
    </>}
  </Modal>;
}

export function FaceApprovals({ org, revision, user, onSaved, initialStatus, initialDevice }: Props) {
  const [device, focus] = useState(() => initialDevice && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(initialDevice) ? initialDevice : "");
  const [target, select] = useState<Selection>();
  const [status, setStatus] = useState(() => initialStatus && Object.hasOwn(approvalStates, initialStatus) ? initialStatus : "");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const filters = { org_id: org?.id, device_id: device, q: search, status };
  const path = "/face-approvals" + query({ ...filters, offset: page * 25 });
  const { data, error } = useResource<Queue>(path, revision, 30000, "platform");

  return <section className="face-approvals" aria-label="얼굴인식 기기 승인">
    {!org && <div className="op-title"><div>
      <h1>기기 승인</h1>
      <p>iPhone, iPad, Android 키오스크의 얼굴 인증 방식과 승인 기간을 관리하세요.</p>
    </div><a className="op-link" href="#changes">변경 이력</a></div>}
    <div className="desk-register">
    <form className="approval-filters" role="search" aria-label="기기 검색" onSubmit={event => {
      event.preventDefault();
      focus(""); setSearch(textField(new FormData(event.currentTarget), "q")); setPage(0);
    }} onReset={() => { focus(""); setStatus(""); setSearch(""); setPage(0); }}>
      <button type="button" className="pending-filter" aria-pressed={status === "pending"}
        onClick={() => { setStatus(status === "pending" ? "" : "pending"); setPage(0); }}>승인 대기만 보기</button>
      <div className="approval-select"><Picker label="승인 상태" value={status} onChange={value => {setStatus(value);setPage(0);}}
        options={[{value:"",label:"전체 상태"},...Object.entries(approvalStates).map(([value,label])=>({value,label}))]}/></div>
      <input aria-label="기관, 기기명 또는 계정" name="q" type="search" placeholder="기관, 기기명 또는 계정" maxLength={100}
        onChange={event => { if (!event.target.value && search) { setSearch(""); setPage(0); } }}/>
      <button className="btn" type="submit"><Search aria-hidden/>검색</button>
      <div className="export-actions">
        {device && <button type="button" className="link" onClick={()=>focus("")}>전체 기기 보기</button>}
        {(status || search) && <button type="reset" className="link">초기화</button>}
        {data && <span className="list-count" role="status">{device || status || search ? "검색 결과" : "전체"} <b>{data.total.toLocaleString()}대</b></span>}
        <ExcelButton area="platform" name="기기 승인" path={"/face-approvals"+query({...filters,excel:"true"})}/>
      </div>
    </form>
    {!data ? <Loading error={error}/> : <>
      <div className="op-directory">
        <div className="approval-row approval-head" aria-hidden="true">
          <span>{org ? "사업장" : "기관 · 사업장"}</span><span>기기 · 계정</span><span>앱 · 인증 방식 · 최근 연결</span>
          <span>승인 상태 · 만료일</span><span>관리</span>
        </div>
        {data.items.length ? <ul>{data.items.map(item => {
          const open = (stop: boolean) => select({ item, stop, today: data.today, latest: data.latest });
          return <li className="approval-row" key={item.org_id + item.device_id}>
            <div className="approval-site">
              {org ? item.site : <>
                <a className="op-link" href={"#" + item.org_id + "/approvals"}>{item.organization}</a>
                <small>{item.site}</small>
              </>}
            </div>
            <div className="approval-name"><strong>{item.device}</strong><small>{account(item)}</small></div>
            <div className="approval-version">{appLabel(item)}
              {item.camera && item.camera !== "unavailable" && <small className="approval-method">{cameraLabels[item.camera]}</small>}
              <small>{item.last_seen ? updated(item.last_seen) : "연결 기록 없음"}</small>
            </div>
            <div className="approval-status">
              <Pill tone={item.status === "active" ? "good" : item.status === "pending" ? "approval-pending" :
                item.status === "changed" || item.status === "expired" ? "warn" : ""}>
                {approvalLabel(item)}
              </Pill>
              {item.reason ? <small>{approvalReasons[item.reason]}</small> :
                item.expires && <small>{item.stopped_at ? localDate(item.stopped_at).slice(0, 10) + " 중지" : expiry(item.expires) + "까지"}</small>}
            </div>
            <div className="approval-actions">
              {!item.reason && <button className={"btn" + (item.status === "pending" ? " primary" : "")}
                aria-haspopup="dialog" onClick={() => open(false)}>{action(item)}</button>}
              {item.can_stop && <button className="btn negative" aria-haspopup="dialog" onClick={() => open(true)}>중지</button>}
            </div>
          </li>;
        })}</ul> : <Empty>{device || status || search ? "조건에 맞는 기기가 없습니다." :
          "출석 체크용 키오스크 계정으로 로그인하고 기기를 동기화하세요. Android는 무브패스 0.6.5 시험 앱이 필요합니다."}</Empty>}
      </div>
      <Pager total={data.total} page={page} set={setPage} size={25}/>
    </>}
    </div>
    {target && <ApprovalDialog target={target} user={user} close={() => select(undefined)} saved={onSaved}/>}
  </section>;
}
