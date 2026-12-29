import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, History, KeyRound, MonitorCog, ScanFace, ShieldAlert, UserRoundCheck } from "lucide-react";
import { stamp, localDate } from "@/lib/api";
import { allowed, can } from "@/lib/features";
import { appVersion, approvalLabel, approvalReasons, cameraLabels, type FaceApproval } from "@/lib/faceApproval";
import { deviceStatus, deviceTone, healthText } from "@/lib/deviceStatus";
import type { Context, Device } from "@/lib/types";
import { kioskLabel } from "@/lib/tenantAddress";
import { CopyValue } from "../CopyValue";
import { Modal, Pill } from "../Shared";
import { commands, devicePlatforms, purposes, type Command } from "./options";

function faceGuide(approval: FaceApproval) {
  if (approval.reason) return approvalReasons[approval.reason];
  if (approval.status !== "active") {
    return "무브패스 서비스 운영자에게 이 기기의 " +
      (approval.status === "pending" ? "승인을" : "재승인을") + " 요청하세요. 승인 후 앱에서 기기를 동기화하세요.";
  }
  return approval.moveface
    ? "기기에서 승인 상태를 확인하세요. 이 기기는 얼굴을 대조해도 출석이 기록되지 않습니다."
    : "무브패스 앱의 관리자 메뉴에서 기기를 동기화한 뒤 ‘회원 얼굴 등록’을 선택하세요.";
}

function FaceAccess({approval}: {approval: FaceApproval}) {
  const active = approval.status === "active";
  return <section className="inspector-section face-access">
    <h3><ScanFace aria-hidden/>얼굴인식
      <Pill tone={active ? "good" : approval.reason === "connect" ? "" : "warn"}>{approvalLabel(approval)}</Pill>
    </h3>
    {active && approval.expires && <strong>{localDate(approval.expires - 1).replace("T", " ")}까지 · 한국 시간</strong>}
    {approval.camera && approval.camera !== "unavailable" && <p>{cameraLabels[approval.camera]}</p>}
    <p>{faceGuide(approval)}</p>
    {!approval.reason && approval.camera === "rgb_challenge_v1" &&
      <p>고개 방향과 표정을 확인합니다. 앱 버전이나 인증 방식이 바뀌면 운영자의 재승인이 필요합니다.</p>}
  </section>;
}

function OperatorKey({device, editable, command}: {device: Device; editable: boolean; command: (cmd: Command) => void}) {
  const expires = device.operator_expires;
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!expires || expires <= now) return;
    const timeout = window.setTimeout(() => setNow(Date.now() / 1000), Math.min(86400000, (expires - now) * 1000 + 50));
    return () => window.clearTimeout(timeout);
  }, [expires, now]);
  const valid = !!expires && expires > now;
  const canIssue = editable && !device.local_sync && device.state === "paired" && device.public_key_hash;
  const state = device.local_sync ? "기기에서 관리" : device.operator_locked ? "잠김" :
    !expires ? "미발급" : valid ? stamp(expires) + " 만료" : "만료";
  return <section className="inspector-section device-key">
    <div>
      <h3><KeyRound aria-hidden/>관리자 키</h3>
      <p>{state}</p>
    </div>
    {canIssue && <div className="actions wrap">
      {!!expires && <button type="button" className="link key-revoke" aria-haspopup="dialog" onClick={() => command("revoke")}>{commands.revoke}</button>}
      <button type="button" className="btn primary" aria-haspopup="dialog" onClick={() => command("issue")}>{commands.issue}</button>
    </div>}
  </section>;
}

interface Props {
  ctx: Context;
  device: Device;
  close: () => void;
  command: (cmd: Command) => void;
}

export function DeviceDetails({ctx, device: d, close, command}: Props) {
  const {session} = ctx;
  const writer = session.role !== "auditor";
  const editable = writer && !["wipe", "wiped"].includes(d.state);
  const hasFace = can(session, "face") && d.platform !== "windows";
  const signed = hasFace && !d.local_sync;
  const visits = allowed(session, "visits") && d.purpose !== "access";
  const version = appVersion(d.app_version);
  const status = deviceStatus(d);
  const record = {device_id:d.id, label:d.name};
  return <Modal title={d.name} close={close} inspector>
    <section className="inspector-section device-summary">
      <div className="device-summary-line"><strong>{d.site_name} · {purposes[d.purpose]}</strong>
        <Pill tone={deviceTone(d)}>{status}</Pill></div>
      <dl className="details">
        <dt>키오스크 아이디</dt>
        <dd>{d.kiosk_login ? <CopyValue label="키오스크 아이디" value={kioskLabel(d.kiosk_login)}/> : "계정 없음"}</dd>
        <dt>운영체제 · 앱</dt>
        <dd>{devicePlatforms[d.platform]}{version && " · " + (d.face_approval?.moveface ? version + " · 출석 미기록" : "무브패스 " + version)}</dd>
        <dt>마지막 통신</dt>
        <dd>{d.last_seen ? stamp(Date.parse(d.last_seen) / 1000) : "연결 기록 없음"}</dd>
        {d.intake_paused && <><dt>현장 접수</dt><dd>일시 정지</dd></>}
      </dl>
      {(visits || signed) && <div className="detail-links">
        {visits && <button type="button" onClick={() => ctx.go("visits", record)}><UserRoundCheck/>출석·이용 기록<ChevronRight/></button>}
        {signed && <button type="button" onClick={() => ctx.go("logs", record)}><History/>인증 기록<ChevronRight/></button>}
      </div>}
    </section>
    {signed && d.face_approval && <FaceAccess approval={d.face_approval}/>}
    {hasFace && d.local_sync && <section className="inspector-section">
      <h3><ScanFace aria-hidden/>기기 내 얼굴인식</h3>
      <p>동의한 사용자의 명단과 출석 이력을 동기화합니다. 사진과 얼굴 특징값은 기기에만 보관됩니다.</p>
    </section>}
    {(d.local_sync ? hasFace : can(session,"people")) && <OperatorKey device={d} editable={editable} command={command}/>}
    {editable && !d.local_sync && <section className="inspector-section detail-actions">
      <h3>키오스크 계정</h3>
      <button type="button" aria-haspopup="dialog" onClick={() => command("account")}>{d.kiosk_login ? "비밀번호 재설정" : "계정 만들기"}<ChevronRight/></button>
      {d.kiosk_login && d.state !== "new" && <button type="button" aria-haspopup="dialog" onClick={() => command("replace")}>{commands.replace}<ChevronRight/></button>}
      {d.state === "new" && !d.kiosk_login && <button type="button" aria-haspopup="dialog" onClick={() => command("reissue")}>{commands.reissue}<ChevronRight/></button>}
    </section>}
    <details className="inspector-section inspector-fold">
      <summary><MonitorCog/>기기 진단 및 기술 정보<ChevronDown/></summary>
      <dl className="details">
        <dt>단말 ID</dt><dd><CopyValue label="단말 ID" value={d.id}/></dd>
        <dt>공개 키 지문</dt><dd>{d.public_key_hash ? <CopyValue label="공개 키 지문" value={d.public_key_hash}/> : "연결 전"}</dd>
        {(!d.health || status !== healthText[d.health]) && <><dt>기기 상태</dt><dd>{d.health ? healthText[d.health] : "미수신"}</dd></>}
        <dt>가용 메모리</dt><dd>{d.memory_mb != null ? d.memory_mb + " MB" : "미수신"}</dd>
        {hasFace && <><dt>인증 모델</dt><dd>{d.model_version ?? "미지정"}</dd></>}
        {signed && <><dt>무결성 승인 만료</dt><dd>{d.trusted_until ? stamp(d.trusted_until) : "미승인"}</dd></>}
      </dl>
      {signed && writer && d.state === "paired" && <>
        <p>무결성 승인은 서명된 승인서로 기기를 검증합니다. 앱의 얼굴인식 사용 승인은 서비스 운영자가 관리합니다.</p>
        <button type="button" className="btn" aria-haspopup="dialog" onClick={() => command("integrity")}>{commands.integrity}</button>
      </>}
    </details>
    {editable && <details className="inspector-section inspector-fold device-control">
      <summary><ShieldAlert/>{d.state === "new" ? "기기 폐기" : d.state === "blocked" ? "사용 재개 및 폐기" : "사용 중지 및 폐기"}<ChevronDown/></summary>
      <p>원격 폐기 시 기기의 미전송 기록을 복구할 수 없습니다.</p>
      <div className="actions wrap">
        {d.state === "paired" && <button type="button" className="btn" aria-haspopup="dialog" onClick={() => command("block")}>{commands.block}</button>}
        {d.state === "blocked" && <button type="button" className="btn" aria-haspopup="dialog" onClick={() => command("resume")}>{commands.resume}</button>}
        <button type="button" className="btn negative" aria-haspopup="dialog" onClick={() => command("wipe")}>{commands.wipe}</button>
      </div>
    </details>}
  </Modal>;
}
