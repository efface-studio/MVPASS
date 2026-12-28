export const followUps = {
  identity: "가입자 본인 확인",
  consent: "동의 증빙 확인",
  information: "신청 정보 확인",
  visit: "안내 데스크 방문",
};

export type FollowUp = keyof typeof followUps;
