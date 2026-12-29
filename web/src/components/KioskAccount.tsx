import { Check, Copy } from "lucide-react";
import { useId, useState } from "react";
import { z } from "zod";
import { kioskLabel, tenantLabel } from "@/lib/tenantAddress";
import { Modal } from "./Shared";

export type KioskReceipt = { device_id: string; kiosk_login: string };

const suffix = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,31}$/);

export function readAccount(form: FormData, slug: string, current?: string | null) {
  const checked = suffix.safeParse(current ? current.slice(slug.length + 1) : form.get("account"));
  if (!checked.success) throw new Error("아이디는 영문이나 숫자로 시작하는 2~32자로 입력해 주세요.");
  const password = form.get("password");
  if (typeof password !== "string" || password.trim().length < 8 || password.length > 256 ||
      password === checked.data || password === slug + "." + checked.data ||
      password.normalize("NFC") === tenantLabel(slug) + "." + checked.data) {
    throw new Error("아이디와 다른 8자 이상의 비밀번호를 입력해 주세요.");
  }
  if (password !== form.get("repeat")) throw new Error("비밀번호가 일치하지 않습니다.");
  return { login: checked.data, password };
}

export function AccountFields({ slug, current }: { slug: string; current?: string | null }) {
  const help = useId();
  const prefix = tenantLabel(slug);
  return <>
    {current ? <dl className="details"><dt>키오스크 아이디</dt><dd>{kioskLabel(current)}</dd></dl> :
      <label>키오스크 아이디
        <span className="kiosk-login-id">
          <span aria-hidden>{prefix}.</span>
          <input name="account" aria-label="키오스크 아이디" required minLength={2} maxLength={32}
            autoComplete="off" placeholder="lobby" autoCapitalize="none" spellCheck={false} aria-describedby={help}/>
        </span>
        <small id={help}>기관 주소 {prefix}. 뒤에 붙일 아이디를 입력하세요. 영문 소문자와 숫자로 시작하고 -와 _를 포함해 2~32자까지 쓸 수 있어요.</small>
      </label>}
    <label>{current ? "새 비밀번호" : "비밀번호"}
      <input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={256}
        required placeholder="8자 이상"/>
    </label>
    <label>비밀번호 확인
      <input name="repeat" type="password" autoComplete="new-password" required minLength={8}
        maxLength={256} placeholder="비밀번호 다시 입력"/>
    </label>
  </>;
}

export function AccountSaved({ login, connected, close }: {
  login: string; connected: boolean; close: () => void;
}) {
  const display = kioskLabel(login);
  const [copied, setCopied] = useState<"display" | "legacy" | "failed">();
  async function copy(kind: "display" | "legacy") {
    try {
      await navigator.clipboard.writeText(kind === "display" ? display : login);
      setCopied(kind);
    } catch { setCopied("failed"); }
  }
  return <Modal title="키오스크 계정 저장 완료" close={close}>
    <div className="kiosk-id-result">
      <label>키오스크 아이디
        <input readOnly value={display} onFocus={e => e.currentTarget.select()}/>
      </label>
      <button type="button" className="btn" onClick={() => copy("display")}>
        {copied === "display" ? <Check/> : <Copy/>}{copied === "display" ? "복사됨" : "복사"}
      </button>
    </div>
    {login !== display && <button type="button" className="link" onClick={() => copy("legacy")}>
      {copied === "legacy" ? "이전 앱용 아이디 복사됨" : "한글 입력이 안 되는 이전 앱용 아이디 복사"}
    </button>}
    <span role="status" className={copied === "failed" ? "negative" : "sr-only"}>
      {copied === "failed" ? "복사할 수 없어요. 아이디를 직접 선택해 주세요." : copied && "아이디 복사 완료"}
    </span>
    <p>{connected ? "현재 기기는 연결을 유지합니다. 다른 기기로 옮기려면 상세에서 기기 교체를 선택하세요." :
      "키오스크 앱에서 위 아이디 전체와 설정한 비밀번호로 로그인하세요. 한 계정으로 한 대만 연결할 수 있습니다."}</p>
  </Modal>;
}
