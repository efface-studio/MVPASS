import type { Metadata } from "next";

export const origin = "https://mvpass.kr";
export const brand = "MVPASS";
export const shareTitle = "MVPASSㅣ두 손 가볍게. Just show up.";
export const shareImage = {
  url: origin + "/product/mvpass-share.png?v=7e47609f5b",
  width: 1200, height: 630, type: "image/png", alt: "MVPASS 로고",
};

// Only these public, canonical pages belong in search and assistant indexes.
export const publicPages = {
  home: {
    url: origin + "/",
    title: "무브패스(MVPASS) | QR 출석·행사 신청·대관 관리",
    label: "서비스 소개",
    description: "무브패스는 청소년센터와 기관의 QR·얼굴인식 출석, 행사 신청, 장소 대관과 물품 대여를 한곳에서 관리하고 실적을 Excel·PDF 보고서로 정리합니다.",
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
} as const;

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
