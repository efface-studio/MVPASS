import type { Device } from "./types";

export const healthText = {
  ok: "정상", standby: "카메라 대기", camera: "카메라 오류", memory: "메모리 부족", thermal: "과열",
} satisfies Record<NonNullable<Device["health"]>, string>;

export function needsAttention(d: Device) {
  const failure = d.health !== null && d.health !== "ok" && d.health !== "standby";
  return d.state === "paired" && Boolean(d.assistance || !d.online || failure || d.operator_locked);
}

export function needsApproval(d: Device) {
  return d.face_approval != null && ["pending", "changed", "expired", "stopped"].includes(d.face_approval.status);
}

export function deviceStatus(d: Device) {
  if (d.state === "new") return "연결 대기";
  if (d.state === "wipe") return "폐기 대기";
  if (d.state === "wiped") return "폐기 완료";
  if (d.state === "blocked") return "사용 중지";
  if (!d.online) return "오프라인";
  if (d.health && d.health !== "ok") return healthText[d.health];
  if (d.local_sync || d.platform === "windows" || d.face_approval) return "연결됨";
  if (!d.trusted_until || d.trusted_until <= Date.now() / 1000) return "검증 대기";
  return "정상";
}

export function deviceTone(d: Device) {
  if (d.state === "new") return "";
  if (d.state === "paired" && d.online && d.health === "standby") return "info";
  return ["정상", "연결됨"].includes(deviceStatus(d)) ? "good" : "warn";
}
