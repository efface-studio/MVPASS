import { useOrganization } from "./OrganizationBrand";
import Image from "next/image";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, Copy, LoaderCircle, X } from "lucide-react";
import { errorText } from "@/lib/api";

export function Brand({operator=false}:{operator?:boolean}={}) {
  const {name,branding}=useOrganization();
  if(!operator&&branding.logo)return <span className="brand tenant-mark"><Image src={"data:image/png;base64,"+branding.logo} width={720} height={240} alt={name+" 로고"} loading="eager" unoptimized /></span>;
  return <span className="brand"><Image src={operator?"/mvpass-operator.svg":"/mvpass.svg"} width={125} height={20} alt="MovePass" loading="eager" unoptimized /></span>;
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
}

export function Modal({ title, children, close, onSave, save = "저장", danger = false, extra }: ModalProps) {
  const headingId=useId();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  useEffect(()=>{
    const dialog=ref.current;
    if(error&&dialog?.querySelector(".policy-target")&&!dialog.querySelector('[data-empty="true"],:invalid')){
      dialog.querySelector<HTMLElement>(".fields > [role=alert]")?.scrollIntoView({block:"center"});
    }
  },[error]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!onSave || busy) return;
    const invalid = event.currentTarget.querySelector<HTMLElement>('[data-empty="true"],:invalid');
    if (invalid) {
      let section=invalid.closest("details");
      while(section){section.open=true;section=section.parentElement?.closest("details")??null;}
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
  return <dialog ref={ref} aria-labelledby={headingId} onCancel={(event) => {
    event.preventDefault(); event.stopPropagation(); if (!busy) close();
  }}>
    <form noValidate onSubmit={submit}>
      <header><h2 id={headingId}>{title}</h2><button type="button" className="icon" aria-label="닫기" onClick={close} disabled={busy}><X size={20} /></button></header>
      <div className="fields">{children}{error && <p className="notice error" role="alert">{error}</p>}</div>
      <footer>{!busy&&extra}<button className="btn" type="button" onClick={close} disabled={busy}>{onSave ? "취소" : "닫기"}</button>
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
