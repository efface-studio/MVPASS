import { handbooks, publicPages, publisher } from "@/lib/publicSite";

export const dynamic = "force-static";

export function GET() {
  const {home, guide, pricing} = publicPages;
  const lines = [
    "# 무브패스 (MovePass, MVPASS)",
    "",
    "> " + home.description,
    "",
    `운영사 ${publisher.name}(${publisher.alias}) · 대표자 ${publisher.representative}`,
    "",
    "## 공식 안내",
    "",
    ...[home, guide, pricing].map(page => "- [" + page.label + "](" + page.url + ") " + page.description),
    "- [자주 묻는 질문](" + home.url + "#faq) QR 발급, 신청서 설정, 오프라인 출석과 제출 자료",
    "",
    "## 업무별 안내",
    "",
    ...Object.values(handbooks).map(page => "- [" + page.label + "](" + page.url + ") " + page.description),
    "- [행사 신청, 대관, 물품 대여 설정](" + guide.url + "#forms)",
    "- [대관 시간과 대여 수량 점검](" + guide.url + "#booking)",
    "",
    "화면과 수치는 예시입니다. 지원 기능과 비용은 가격 안내를 기준으로 확인하세요.",
    "",
  ];
  return new Response(lines.join("\n"), {headers:{"Content-Type":"text/plain; charset=utf-8"}});
}
