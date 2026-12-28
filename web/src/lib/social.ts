export const providers = {
  naver: { name: "네이버", host: "nid.naver.com", console: "https://developers.naver.com/apps/" },
  kakao: { name: "카카오", host: "kauth.kakao.com", console: "https://developers.kakao.com/console/app" },
  google: { name: "Google", host: "accounts.google.com", console: "https://console.cloud.google.com/auth/clients" },
} as const;

export type Provider = keyof typeof providers;
export type SocialConnection = { state: "connect"; ticket: string; provider: Provider; signed_in: boolean; auto_login?: boolean };
export type SocialOptions = { enabled: Provider[]; linked: Provider[] };
