export const approvalStates = {
  pending: "승인 대기", changed: "재승인 필요", active: "승인됨",
  expired: "기간 만료", stopped: "승인 중지", unavailable: "승인 불가",
};
export const approvalReasons = {
  organization: "기관 이용 중지", features: "얼굴 인증·회원 로그인 기능 확인 필요",
  site: "사업장 이용 중지", model: "별도 인증 모델 사용 중", blocked: "기관에서 기기 차단",
  connect: "키오스크 계정으로 로그인한 뒤 동기화하세요.", account: "기기 계정 확인 필요",
  ipad_update: "iPad에서 무브패스 앱을 업데이트한 뒤 다시 열어 주세요.",
  ipad_camera: "호환되는 전면 TrueDepth 카메라가 없습니다. QR이나 회원 로그인을 이용하세요.",
  unsupported: "얼굴 등록을 지원하는 무브패스 시험 버전이 필요합니다.",
  build: "앱 버전 확인 필요", scheduled: "승인 시작 전",
};
export interface FaceApproval {
  moveface: boolean;
  status: keyof typeof approvalStates;
  reason: keyof typeof approvalReasons | null;
  expires: number | null;
}

export function approvalLabel(approval: FaceApproval) {
  if (approval.reason === "ipad_update") return "앱 업데이트 필요";
  if (approval.reason === "ipad_camera") return "카메라 미지원";
  return approval.reason === "connect" ? "연결 대기" : approvalStates[approval.status];
}
