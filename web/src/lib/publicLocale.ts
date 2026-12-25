export const languages = { ko: "한국어", en: "English", zh: "简体中文", ja: "日本語" };
export type Language = keyof typeof languages;
export function isLanguage(value: string): value is Language {
  return Object.hasOwn(languages, value);
}
export const prefix = (lang: Language) => lang === "ko" ? "" : "/" + lang;
export const words = (lang: Language) => (ko: string, en: string, zh: string, ja: string) =>
  ({ ko, en, zh, ja })[lang];

export function navigation(lang: Language) {
  const t = words(lang);
  return {
    home: t("서비스 소개", "Overview", "服务介绍", "サービス紹介"),
    features: t("주요 기능", "Features", "主要功能", "主な機能"),
    kiosk: t("키오스크", "Kiosks", "自助终端", "キオスク"),
    devices: t("키오스크 권장 사양", "Device requirements", "设备要求", "推奨環境"),
    apply: t("대관·행사·대여", "Bookings & events", "预约与活动", "予約・イベント"),
    admin: t("관리자 기능", "Admin tools", "管理功能", "管理機能"),
    check: t("출석 방법", "How to check in", "签到方式", "チェックイン方法"),
    prices: t("가격 안내", "Pricing", "价格", "料金"),
    faq: t("자주 묻는 질문", "FAQ", "常见问题", "よくある質問"),
    guide: t("도입 가이드", "Getting started", "使用指南", "導入ガイド"),
    login: t("관리자 로그인", "Admin login", "管理员登录", "管理者ログイン"),
    contact: t("도입 문의", "Contact us", "联系我们", "お問い合わせ"),
    policies: t("정책 안내", "Policies", "政策中心", "ポリシー"),
    privacy: t("개인정보 처리방침", "Privacy policy", "隐私政策", "プライバシーポリシー"),
    cookies: t("쿠키 정책", "Cookie policy", "Cookie 政策", "Cookie ポリシー"),
    terms: t("서비스 이용약관", "Terms of use", "服务条款", "利用規約"),
    face: t("얼굴 정보 처리 안내", "Facial data", "人脸信息处理", "顔情報の取り扱い"),
    skip: t("본문으로 이동","Skip to content","跳至正文","本文へ移動"),
  };
}
