import { tenantLabel } from "@/lib/tenantAddress";
import { useEffect, useRef, useState } from "react";
import { FileCheck2 } from "lucide-react";
import { errorText } from "@/lib/api";
import { Modal } from "../Shared";
import { cancelUpload, register, verifyFile, type Preview } from "./ipa";
import type { Organization } from "./ota";

interface Props {
  organizations: Organization[];
  csrf: string;
  close: () => void;
  done: (message: string) => void;
}

function expiry(seconds: number) {
  return new Date(seconds * 1000).toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul", dateStyle: "long", timeStyle: "short",
  });
}

export function IosRegistration({organizations, csrf, close, done}: Props) {
  const [orgId, select] = useState("");
  const [file, choose] = useState<File>();
  const [error, report] = useState("");
  const [progress, setProgress] = useState<number>();
  const [preview, setPreview] = useState<Preview>();
  const [committing, setCommitting] = useState(false);
  const task = useRef<AbortController | null>(null);
  const ticket = useRef("");
  const org = organizations.find(o => o.id === orgId && o.active);
  const current = org?.packages.ios;
  const checking = progress !== undefined;

  useEffect(() => () => {
    task.current?.abort();
    if (ticket.current) void cancelUpload(ticket.current, csrf).catch(() => {});
  }, [csrf]);

  async function inspect() {
    if (!org || !file || checking) return;
    report("");
    setProgress(0);
    const controller = new AbortController();
    task.current = controller;
    try {
      const result = await verifyFile(org.id, file, csrf, controller.signal,
        id => { ticket.current = id; }, setProgress);
      setPreview(result);
    } catch (e) {
      if (controller.signal.aborted) return;
      controller.abort();
      report(errorText(e));
      if (ticket.current) await cancelUpload(ticket.current, csrf).catch(() => {});
      ticket.current = "";
    } finally {
      setProgress(undefined);
    }
  }

  async function confirm() {
    if (!org || !preview || !ticket.current || committing) return;
    setCommitting(true);
    const controller = new AbortController();
    task.current = controller;
    try {
      const result = await register(ticket.current, preview.sha256, csrf, controller.signal);
      ticket.current = "";
      done(org.name + "의 iOS " + result.version + " (빌드 " + result.build +
        ") 설치 파일을 등록했습니다. 연결된 기기에 보내려면 ‘업데이트 발행’을 선택하세요.");
    } finally {
      setCommitting(false);
    }
  }

  return <Modal title="iOS 서명본 등록" close={close}
    onSave={preview ? confirm : undefined} save="설치 파일 등록"
    extra={!preview && !checking && <button type="button" className="btn primary"
      disabled={!file || !org} onClick={inspect}>서명 검사</button>}>
    <div className="ipa-form">
      {preview && org ? <>
        <div className="ipa-summary">
          <FileCheck2 aria-hidden size={24}/>
          <div><strong>서명 확인 완료</strong><small>{file?.name}</small></div>
        </div>
        <dl>
          <dt>대상 기관</dt><dd>{org.name}<small>{tenantLabel(org.slug)}.mvpass.kr</small></dd>
          <dt>새 버전</dt><dd>{preview.version} · 빌드 {preview.build}</dd>
          <dt>프로파일 등록 기기</dt><dd>{preview.devices}대</dd>
          <dt>만료일</dt><dd>{expiry(preview.valid_until)} (한국 시간)</dd>
        </dl>
        <p>프로파일에 포함된 기기는 이 기관에만 연결됩니다. 기기 수와 대상 기관을 확인하세요.</p>
        {current && <p className="notice">등록하면 기존 {current.version} 설치 링크와 이전 버전의 다운로드가 만료됩니다.</p>}
        <p role="status">{committing ? "최종 서명을 다시 확인하고 등록하는 중입니다." :
          "등록 후 기관 관리자가 새 설치 링크를 만들 수 있습니다. 연결된 기기에 적용하려면 업데이트를 별도로 발행해 주세요."}</p>
      </> : <>
        <label>대상 기관
          <select value={orgId} disabled={checking} onChange={e => { select(e.target.value); report(""); }}>
            <option value="">기관 선택</option>
            {organizations.filter(o => o.active).map(o =>
              <option key={o.id} value={o.id}>{o.name} · {tenantLabel(o.slug)}.mvpass.kr</option>)}
          </select>
        </label>
        {org && <small>{current ? "현재 " + current.version + " · 빌드 " + current.build : "아직 등록한 iOS 설치 파일이 없습니다."}</small>}
        <label>Ad Hoc 서명본
          <input type="file" accept=".ipa" disabled={checking}
            onChange={e => { choose(e.target.files?.[0]); report(""); }}/>
        </label>
        <small>IPA 파일 1개 · 최대 512MB</small>
        <p>해당 기관의 iPhone과 iPad만 포함해 Apple Distribution으로 서명한 파일을 올려 주세요. 인증서나 개인 키는 올리지 마세요.</p>
        {checking && <div role="status">
          <span>{progress === 100 ? "서명과 등록 기기를 확인하고 있습니다." : "파일 전송 중 " + progress + "%"}</span>
          <progress aria-label="파일 전송률" value={progress} max={100}/>
        </div>}
        {error && <p role="alert" className="notice error">{error}</p>}
      </>}
    </div>
  </Modal>;
}
