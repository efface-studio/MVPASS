import type { Metadata } from "next";

export const origin = "https://mvpass.kr";
export const brand = "MVPASS";
export const shareTitle = "MVPASSㅣ두 손 가볍게. Just show up.";
export const shareImage = {
  url: origin + "/product/mvpass-share.png?v=10101f9e9b",
  width: 1200, height: 630, type: "image/png", alt: "MVPASS 로고",
};

export const publisher = {
  name: "이페이스", alias: "efface", representative: "서지완", email: "contact@efface.dev",
} as const;

export const handbooks = {
  "qr-attendance": {
    url: origin + "/guide/qr-attendance",
    title: "QR 출석 방법과 회원 로그인 | 무브패스",
    label: "QR 출석",
    description: "회원 웹에서 QR 코드를 발급하고 키오스크에 보여 주는 순서와 유효시간이 지났을 때 다시 발급하는 방법을 안내합니다.",
  },
  "entry-exit": {
    url: origin + "/guide/entry-exit",
    title: "입출입 관리와 비회원·단체 현장 접수 | 무브패스",
    label: "입출입 관리",
    description: "기관에서 입장 정원과 이용 시간을 정하고, 회원과 비회원의 입퇴장이나 단체 방문 인원을 기록하는 방법을 예시로 살펴보세요.",
  },
  "youth-center": {
    url: origin + "/guide/youth-center",
    title: "청소년센터 운영 가이드 | 동아리·대관·행사 신청 관리",
    label: "청소년센터 운영",
    description: "청소년센터의 동아리 활동, 연습실 대관, 장비 대여와 행사 대기 접수를 무브패스에서 관리하는 과정을 밴드 공연 예시로 설명합니다.",
  },
  reports: {
    url: origin + "/guide/reports",
    title: "기관 실적 보고 자동화 | 출석·행사 집계와 Excel·PDF 서식",
    label: "실적 보고 자동화",
    description: "무브패스가 출석 건수, 행사 참석자, 대관과 대여 내역을 월별로 집계하는 기준과 분기 실적을 엑셀·PDF로 제출하는 절차를 확인하세요.",
  },
} as const;

export type Handbook = keyof typeof handbooks;

// Only these public, canonical pages belong in search and assistant indexes.
export const publicPages = {
  home: {
    url: origin + "/",
    title: "무브패스(MVPASS) | QR 출석·행사 신청·대관 관리",
    label: "서비스 소개",
    description: "무브패스(MovePass)는 청소년센터와 기관의 QR·얼굴인식 출석, 행사 신청, 장소 대관과 물품 대여를 한곳에서 관리하고 실적을 Excel·PDF 보고서로 정리합니다.",
  },
  guide: {
    url: origin + "/guide",
    title: "QR 출석과 행사 접수 시스템 도입 가이드 | 무브패스",
    label: "도입 가이드",
    description: "기관에 맞는 출석 방식과 기기, 행사 신청서의 수집 항목, 대관·대여 설정, 제출용 엑셀과 PDF 양식을 청소년센터 운영 예시로 확인하세요.",
  },
  pricing: {
    url: origin + "/pricing",
    title: "무브패스 가격 안내 | 등급별 구매 비용과 유지보수비",
    label: "가격 안내",
    description: "필요한 기능을 고르고 베이직, 스탠다드, 기관·단체·센터의 일시 구매와 분납 예상 비용을 비교하세요. 월 유지보수비는 모두 10만 원이며 서버비와 부가세는 별도입니다.",
  },
  ...handbooks,
} as const;

// Public documents need a full navigation so the HTML and its CSP nonce stay together.
// Public HTML is delivered independently from the private Next.js server.
export const adminPath = "/admin";
export const pricingPath = new URL(publicPages.pricing.url).pathname;
export const homePath = "/home";
export const guidePath = new URL(publicPages.guide.url).pathname;

export type PublicPage = keyof typeof publicPages;

export function publicMetadata(page: PublicPage): Metadata {
  const {url, title, description} = publicPages[page];
  const socialTitle = page === "home" ? shareTitle : title;
  return {
    title, description,
    alternates: {canonical: url},
    robots: {index:true, follow:true, "max-image-preview":"large", "max-snippet":-1},
    openGraph: {
      type: "website", url, siteName: brand, locale: "ko_KR",
      title: socialTitle, description, images: [shareImage],
    },
    twitter: {card:"summary_large_image", title:socialTitle, description, images:[shareImage]},
  };
}
