import { useState } from "react";
import { BellRing, Check } from "lucide-react";
import { errorText, request, segment, stamp } from "@/lib/api";
import type { Context, Device } from "@/lib/types";

const language = { ko: "한국어", zh: "중국어", ja: "일본어", en: "영어" };

function Call({ ctx, device }: { ctx: Context; device: Device }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const call = device.assistance;
  if (!call) return null;
  const { id, requested_at, accepted } = call;
  async function update() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await request(`/devices/${segment(device.id)}/help`, "POST",
        { id, action: accepted ? "complete" : "accept" }, ctx.session.csrf);
      ctx.refresh(accepted ? "도움을 마쳤습니다." : "직원 호출을 확인했습니다.");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  return <div className="staff-call">
    {accepted ? <Check aria-hidden="true"/> : <BellRing aria-hidden="true"/>}
    <div>
      <strong>{accepted ? "응대 중" : "직원 호출"} · {device.site_name} / {device.name}</strong>
      <p>{stamp(requested_at, false)} · {language[call.language]} 안내 요청</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    {ctx.session.role !== "auditor" &&
      <button type="button" disabled={busy} className={accepted ? "btn" : "btn primary"} onClick={update}>
        {busy ? "처리 중" : accepted ? "응대 완료" : "호출 확인"}
      </button>}
  </div>;
}

export function StaffCalls({ ctx }: { ctx: Context }) {
  const calls = ctx.devices.filter(d => d.assistance && d.state === "paired")
    .sort((a, b) => (a.assistance?.requested_at ?? 0) - (b.assistance?.requested_at ?? 0));
  if (!calls.length) return null;
  return <section className="staff-calls" aria-label="키오스크 직원 호출" aria-live="polite">
    {calls.map(device => <Call key={device.assistance?.id} device={device} ctx={ctx} />)}
  </section>;
}
