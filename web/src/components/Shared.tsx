import { Wordmark } from "./Wordmark";
import { useOrganization } from "./OrganizationBrand";
import Image from "next/image";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, Copy, LoaderCircle, X } from "lucide-react";
import { errorText } from "@/lib/api";
import { focusInvalidControl, invalidControl } from "@/lib/forms";

export function Brand({operator=false}:{operator?:boolean}={}) {
  const {name,branding}=useOrganization();
  if(!operator&&branding.logo)return <span className="brand tenant-mark"><Image src={"data:image/png;base64,"+branding.logo} width={720} height={240} alt={name+" 로고"} loading="eager" unoptimized /></span>;
  return <span className="brand"><Wordmark width={125} alt="MovePass" eager operator={operator}/></span>;
}

export function Loading({ error }: { error?: string }) {
  return error ? <p className="notice error" role="alert">{error}</p> :
    <p className="loading" role="status"><LoaderCircle size={18} aria-hidden="true" /> 불러오는 중</p>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Pill({ tone = "", children }: { tone?: string; children: ReactNode }) {
  return <span className={"pill " + tone}>{children}</span>;
}

interface ModalProps {
  title: string;
  children: ReactNode;
  close: () => void;
  onSave?: (values: FormData) => Promise<void>;
  save?: string;
  danger?: boolean;
  extra?:ReactNode;
  inspector?: boolean;
}

// WebKit does not always focus a button on pointer activation. Give native
// dialogs the same return target for pointer and keyboard users.
export function focusDialogTrigger(event: MouseEvent<HTMLElement>) {
  if (event.target instanceof Element) {
    event.target.closest<HTMLButtonElement>('button[aria-haspopup="dialog"]')?.focus({preventScroll: true});
  }
}

export function Modal({ title, children, close, onSave, save = "저장", danger = false, extra, inspector }: ModalProps) {
  const headingId=useId();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Close while the dialog is still mounted so the browser can restore opener focus.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  useEffect(()=>{
    const dialog=ref.current;
    if(error&&dialog?.querySelector(".policy-target")&&!invalidControl(dialog)){
      dialog.querySelector<HTMLElement>(".fields > [role=alert]")?.scrollIntoView({block:"center"});
    }
  },[error]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!onSave || busy) return;
    const invalid = focusInvalidControl(event.currentTarget);
    if (invalid) {
      setError(invalid.dataset.empty ? (invalid.getAttribute("aria-label") ?? "필수 항목")+" 항목을 선택하세요." : "필수 항목과 입력 형식을 확인하세요.");
      return;
    }
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try { await onSave(values); } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  return <dialog ref={ref} className={inspector ? "inspector" : undefined} aria-labelledby={headingId} onCancel={(event) => {
    event.preventDefault(); event.stopPropagation(); if (!busy) close();
  }}>
    <form noValidate onSubmit={submit}>
      <header><h2 id={headingId}>{title}</h2><button type="button" className="icon" aria-label="닫기" onClick={close} disabled={busy}><X size={20} /></button></header>
      <div className="fields">{children}{error && <p className="notice error" role="alert">{error}</p>}</div>
      {(!inspector || onSave || extra) && <footer>{!busy&&extra}<button className="btn" type="button" onClick={close} disabled={busy}>{onSave ? "취소" : "닫기"}</button>
        {onSave && <button className={"btn " + (danger ? "danger" : "primary")} type="submit" disabled={busy}>{busy ? "처리 중" : save}</button>}
      </footer>}
    </form>
  </dialog>;
}

export function Secret({ value }: { value: string }) {
  const [copied, set] = useState(false);
  return <><textarea readOnly value={value} aria-label="발급 정보" rows={value.length < 20 ? 1 : 6} onFocus={e => e.currentTarget.select()} />
    <button type="button" className="btn" onClick={() => {
      if (navigator.clipboard) navigator.clipboard.writeText(value).then(() => set(true), () => set(false));
    }}>{copied ? <Check /> : <Copy />}{copied ? "복사됨" : "복사"}</button></>;
}

export function Pager({ total, page, set, size }: { total: number; page: number; set: (p: number) => void; size: number }) {
  if (total <= size && page === 0) return null;
  return <div className="pager"><span>총 {total.toLocaleString()}건</span>
    <button className="icon" aria-label="이전 페이지" disabled={page === 0} onClick={() => set(page - 1)}><ChevronLeft /></button>
    <span>{page + 1} / {Math.max(1, Math.ceil(total / size))}</span>
    <button className="icon" aria-label="다음 페이지" disabled={(page + 1) * size >= total} onClick={() => set(page + 1)}><ChevronRight /></button>
  </div>;
}
