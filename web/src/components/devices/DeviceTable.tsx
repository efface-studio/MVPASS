import { ExcelButton } from "../ExcelButton";
import { useState, type ReactNode } from "react";
import { ChevronRight, Monitor, Smartphone, Tablet } from "lucide-react";
import { stamp } from "@/lib/api";
import { can } from "@/lib/features";
import { approvalLabel } from "@/lib/faceApproval";
import { deviceStatus, deviceTone, needsApproval, needsAttention } from "@/lib/deviceStatus";
import type { Context, Device } from "@/lib/types";
import { kioskLabel } from "@/lib/tenantAddress";
import { ListSearch } from "../ListSearch";
import { Picker } from "../Picker";
import { Empty, Pager, Pill } from "../Shared";
import { devicePlatforms, purposes } from "./options";

const all = {value:"all", label:"전체 상태", matches: () => true};
const filters = [
  all,
  {value:"attention", label:"점검 필요", matches: needsAttention},
  {value:"online", label:"온라인", matches: (d:Device) => d.state === "paired" && d.online},
  {value:"offline", label:"오프라인", matches: (d:Device) => d.state === "paired" && !d.online},
  {value:"new", label:"연결 대기", matches: (d:Device) => d.state === "new"},
  {value:"paused", label:"사용 중지", matches: (d:Device) => d.state === "blocked"},
  {value:"retired", label:"폐기 대기·완료", matches: (d:Device) => d.state === "wipe" || d.state === "wiped"},
];
const approvalFilter = {
  value:"approval", label:"얼굴 승인 필요",
  matches: needsApproval,
};
const icons = {android:Tablet, ipados:Tablet, ios:Smartphone, windows:Monitor};
const pageSize = 25;

function FaceState({device}: {device: Device}) {
  const approval = device.face_approval;
  if (approval) {
    const tone = approval.status === "active" ? "good" : approval.status === "pending" ? "info" :
      ["expired","changed","stopped"].includes(approval.status) ? "warn" : "";
    return <>
      <Pill tone={tone}>{approval.reason === "connect" ? "연결 후 확인" : approvalLabel(approval)}</Pill>
      {approval.camera === "rgb_challenge_v1" && <small>동작 확인 시험</small>}
    </>;
  }
  if (device.local_sync) return <>기기 내 인식</>;
  if (device.platform === "windows") return <>지원 안 함</>;
  return <>{device.model_version ?? "모델 미지정"}</>;
}

interface Props {
  ctx: Context;
  inspect: (device: Device) => void;
  children: ReactNode;
}

export function DeviceTable({ctx, inspect, children}: Props) {
  const [query, search] = useState("");
  const [state, filter] = useState("all");
  const [page, setPage] = useState(0);
  const face = can(ctx.session, "face");
  const choices = face && ctx.devices.some(d => d.face_approval)
    ? [all, approvalFilter, ...filters.slice(1)] : filters;
  const selected = choices.find(option => option.value === state) ?? all;
  const term = query.trim().toLowerCase();
  const rows = ctx.devices.filter(d => selected.matches(d) && (!term ||
    [d.name, d.kiosk_login, kioskLabel(d.kiosk_login ?? ""), d.site_name, devicePlatforms[d.platform], purposes[d.purpose]]
      .some(text => text?.toLowerCase().includes(term))));
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const filtered = !!term || selected.value !== "all";

  return <div className="device-list">
    <div className="list-tools">
      <div className="list-filters" role="search" aria-label="키오스크 찾기">
        <ListSearch label="키오스크 검색" placeholder="기기명, 아이디, 사업장" value={query}
          onChange={value => {search(value); setPage(0);}}/>
        <Picker label="기기 상태 필터" value={selected.value} options={choices} onChange={value => {filter(value); setPage(0);}}/>
        <span className="list-count" role="status">{filtered ? "검색 결과" : "전체"} <b>{rows.length.toLocaleString()}대</b></span>
      </div>
      <div className="list-buttons"><ExcelButton ctx={ctx} group="devices" name="키오스크" rows={rows}/>{children}</div>
    </div>
    <div className="surface">
      {!rows.length ? <Empty>{filtered ? <>조건에 맞는 키오스크가 없습니다.
        <button type="button" className="link" onClick={() => {search(""); filter("all"); setPage(0);}}>조건 초기화</button></>
        : "등록한 키오스크가 없습니다."}</Empty> :
        <div className="device-region" role="region" aria-label="키오스크 표">
          <table className="device-table">
            <thead><tr>
              <th scope="col">기기명 · 아이디</th><th scope="col">사업장 · 용도</th>
              <th scope="col">운영체제 · 앱</th><th scope="col">기기 상태</th>
              {face && <th scope="col">얼굴인식</th>}<th scope="col">마지막 통신</th>
              <th scope="col"><span className="sr-only">관리</span></th>
            </tr></thead>
            <tbody>{rows.slice(current * pageSize, (current + 1) * pageSize).map(d => {
              const Icon = icons[d.platform];
              const app = d.app_version ? (d.face_approval?.moveface ? "무브페이스 " : "") +
                d.app_version.replace(/^moveface-/, "") : null;
              return <tr key={d.id}>
                <td className="device-name"><div>
                  <Icon aria-hidden/>
                  <span><strong>{d.name}</strong><small>{d.kiosk_login ? kioskLabel(d.kiosk_login) : "일회용 연결"}</small></span>
                </div></td>
                <td className="device-location">{d.site_name}<small>{purposes[d.purpose]}</small></td>
                <td className="device-system">{devicePlatforms[d.platform]}<small>{app ?? "연결 전"}</small></td>
                <td className="device-health">
                  <Pill tone={deviceTone(d)}>{deviceStatus(d)}</Pill>
                  {d.intake_paused && <small>현장 접수 중지</small>}{d.operator_locked && <small>관리자 키 잠김</small>}
                </td>
                {face && <td className="device-approval"><span>얼굴인식</span><FaceState device={d}/></td>}
                <td className="device-seen">{d.last_seen ? stamp(Date.parse(d.last_seen) / 1000) : "연결 기록 없음"}</td>
                <td className="device-open">
                  <button type="button" aria-label={d.name + " 상세 보기"} aria-haspopup="dialog"
                    onClick={() => inspect(d)}><ChevronRight size={18} aria-hidden/></button>
                </td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
      <Pager total={rows.length} page={current} size={pageSize} set={setPage}/>
    </div>
  </div>;
}
