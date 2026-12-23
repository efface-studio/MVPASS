import { request } from "@/lib/api";

export interface Preview {
  version: string;
  build: number;
  devices: number;
  valid_until: number;
  sha256: string;
}

interface Ticket { id: string; partSize: number; expires: number }

const errors = {
  signature: "Apple Distribution 서명과 배포 팀을 확인해 주세요. 개발용 서명본은 등록할 수 없습니다.",
  format: "일반 MovePass 앱을 Ad Hoc 형식으로 내보낸 IPA 파일을 선택하세요.",
  scope: "다른 기관에 등록된 기기가 있습니다. 이 기관의 기기만 포함해 다시 내보내세요.",
  conflict: "기관의 iOS 설치 파일이 바뀌었습니다. 새로 고침 후 다시 검사하세요.",
  expired: "배포 프로파일 또는 인증서가 만료됐습니다. 새 서명본을 선택하세요.",
  version: "이 기관에 이전에 등록한 빌드보다 높은 빌드 번호를 사용하세요.",
  storage: "Mac에서 파일을 저장하지 못했습니다. 저장 공간을 확인하세요.",
  transfer: "받은 파일이 선택한 파일과 다릅니다. 파일을 다시 전송하세요.",
};

interface Result {
  status: "checking" | "publishing" | "ready" | "registered" | "failed";
  error?: keyof typeof errors;
  preview?: Preview;
}
const base = "/ota/ios/";

export function cancelUpload(ref: string, csrf: string) {
  return request(base + ref + "/cancel", "POST", undefined, csrf, undefined, "platform");
}

function encode(bytes: Uint8Array) {
  let value = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    value += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(value);
}

export async function verifyFile(
  org: string, file: File, csrf: string, signal: AbortSignal,
  started: (id: string) => void, progress: (percent: number) => void,
) {
  if (!/\.ipa$/i.test(file.name) || !file.size || file.size > 512 * 1024 ** 2) {
    throw new Error("최대 512MB까지 .ipa 파일 한 개를 선택할 수 있습니다.");
  }
  if (!crypto.subtle) throw new Error("HTTPS로 연결한 후 다시 시도하세요.");
  const { id, partSize } = await request<Ticket>(base + "start", "POST", {org, size:file.size}, csrf, signal, "platform");
  started(id);
  const total = Math.ceil(file.size / partSize);
  // Keep only one hash per block in memory, even for a 512 MiB package.
  const hashes = new Uint8Array(total * 32);
  let next = 0;
  let sent = 0;
  async function transfer() {
    while (next < total) {
      signal.throwIfAborted();
      const index = next++;
      const data = await file.slice(index * partSize, (index + 1) * partSize).arrayBuffer();
      hashes.set(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), index * 32);
      await request(base + id + "/part", "POST", {index, body:encode(new Uint8Array(data))}, csrf, signal, "platform");
      sent += data.byteLength;
      progress(Math.floor(100 * sent / file.size));
    }
  }
  await Promise.all(Array.from({length:Math.min(total,4)}, transfer));
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", hashes));
  const digest = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  await request(base + id + "/check", "POST", {digest}, csrf, signal, "platform");
  return waitForResult(id, "ready", signal);
}

async function waitForResult(id: string, expected: "ready" | "registered", signal: AbortSignal) {
  const until = Date.now() + 180000;
  while (Date.now() < until) {
    const result = await request<Result>(base + id, "GET", undefined, undefined, signal, "platform");
    if (result.status === "failed") throw new Error(errors[result.error ?? "format"]);
    if (result.status === expected && result.preview) return result.preview;
    await new Promise(resolve => window.setTimeout(resolve, 950));
    signal.throwIfAborted();
  }
  throw new Error(expected === "ready" ? "검사가 지연되고 있습니다. 잠시 후 다시 시도하세요." :
    "등록 결과를 받지 못했습니다. 새로 고침 후 해당 기관의 설치 파일을 확인하세요.");
}

export async function register(id: string, digest: string, csrf: string, signal: AbortSignal) {
  await request(base + id + "/commit", "POST", {digest}, csrf, signal, "platform");
  return waitForResult(id, "registered", signal);
}
