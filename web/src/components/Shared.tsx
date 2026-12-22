import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, Copy, LoaderCircle, X } from "lucide-react";
import { errorText } from "@/lib/api";

export function Brand() {
  return <div className="brand">
    <svg viewBox="0 0 32 32" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="3.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 10V7Q2 2 7 2h3m12 0h3q5 0 5 5v3m0 12v3q0 5-5 5h-3m-12 0H7q-5 0-5-5v-3M10 16l4 4 8-9"/>
    </svg>FacePass
  </div>;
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
}

export function Modal({ title, children, close, onSave, save = "저장", danger = false }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onSave || busy) return;
    const invalid = event.currentTarget.querySelector<HTMLElement>('[data-empty="true"],:invalid');
    if (invalid) {
      invalid.focus();
      setError(invalid.dataset.empty ? (invalid.getAttribute("aria-label") ?? "필수 항목")+" 항목을 선택하세요." : "필수 항목과 입력 형식을 확인하세요.");
      return;
    }
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try { await onSave(values); } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  return <dialog ref={ref} aria-labelledby="dialog-heading" onCancel={(event) => {
    event.preventDefault(); if (!busy) close();
  }}>
    <form noValidate onSubmit={submit}>
      <header><h2 id="dialog-heading">{title}</h2><button type="button" className="icon" aria-label="닫기" onClick={close} disabled={busy}><X size={20} /></button></header>
      <div className="fields">{children}{error && <p className="notice error" role="alert">{error}</p>}</div>
      <footer><button className="btn" type="button" onClick={close} disabled={busy}>{onSave ? "취소" : "닫기"}</button>
        {onSave && <button className={"btn " + (danger ? "danger" : "primary")} type="submit" disabled={busy}>{busy ? "처리 중" : save}</button>}
      </footer>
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
