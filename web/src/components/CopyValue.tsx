import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";

export function CopyValue({label, value}: {label: string; value: string}) {
  const [result, setResult] = useState<"done" | "failed">();
  useEffect(() => {
    if (!result) return;
    const timeout = window.setTimeout(() => setResult(undefined), 2400);
    return () => window.clearTimeout(timeout);
  }, [result]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult("done");
    } catch {
      setResult("failed");
    }
  }

  return <div className="copy-value">
    <span>{value}</span>
    <button type="button" className="icon" onClick={copy} title={label + " 복사"} aria-label={label + " 복사"}>
      {result === "done" ? <Check/> : <Copy/>}
    </button>
    <small role="status" className={result === "failed" ? "negative" : "sr-only"}>
      {result === "done" ? label + " 복사 완료" : result === "failed" ? "직접 선택해 복사해 주세요." : ""}
    </small>
  </div>;
}
