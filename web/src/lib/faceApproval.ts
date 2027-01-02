// Keep the build number visible without exposing the internal client identifier.
export function appVersion(value: string | null | undefined) {
  return value?.replace(/^moveface-/i, "");
}

export const approvalStates = {
  pending: "승인 대기", changed: "재승인 필요", active: "승인됨",
  expired: "기간 만료", stopped: "승인 중지", unavailable: "승인 불가",
};
export const cameraLabels = {
  depth: "TrueDepth · 깊이 확인",
  rgb_challenge_v1: "일반 카메라 · 동작 확인 시험",
  unavailable: "카메라 미지원",
};
export type FaceCamera = keyof typeof cameraLabels;
export const approvalReasons = {
  organization: "기관 이용 중지", features: "얼굴 인증·회원 로그인 기능 확인 필요",
  site: "사업장 이용 중지", model: "별도 인증 모델 사용 중", blocked: "기관에서 기기 차단",
  connect: "키오스크 계정으로 로그인한 뒤 동기화하세요.", account: "기기 계정 확인 필요",
  android_update: "Android용 무브패스 0.6.5 시험 앱에서 기기를 동기화해야 운영자가 재승인할 수 있습니다.",
  ipad_update: "iPad에서 무브패스 앱을 업데이트한 뒤 다시 열어 주세요.",
  ipad_camera: "이 버전은 전면 TrueDepth 카메라가 필요합니다. 앱을 업데이트한 뒤 다시 동기화하세요.",
  camera: "전면 카메라를 사용할 수 없습니다. 앱과 카메라 상태를 확인하고 다시 동기화하세요.",
  unsupported: "얼굴 등록을 지원하는 무브패스 시험 버전이 필요합니다.",
  build: "앱 버전 확인 필요", scheduled: "승인 시작 전",
};
export interface FaceApproval {
  moveface: boolean;
  camera?: FaceCamera | null;
  status: keyof typeof approvalStates;
  reason: keyof typeof approvalReasons | null;
  expires: number | null;
}

export function approvalLabel(approval: FaceApproval) {
  if (approval.reason === "android_update") return "시험 앱 확인 필요";
  if (approval.reason === "ipad_update") return "앱 업데이트 필요";
  if (approval.reason === "ipad_camera" || approval.reason === "camera") return "카메라 미지원";
  return approval.reason === "connect" ? "연결 대기" : approvalStates[approval.status];
}
