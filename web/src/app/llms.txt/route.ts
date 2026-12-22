import { publicPages } from "@/lib/publicSite";

export const dynamic = "force-static";

export function GET() {
  const {home, guide, pricing} = publicPages;
  const lines = [
    "# MVPASS (무브패스)",
    "",
    "> " + home.description,
    "",
    "## 공식 안내",
    "",
    ...[home, guide, pricing].map(page => "- [" + page.label + "](" + page.url + ") " + page.description),
    "- [자주 묻는 질문](" + home.url + "#faq) QR 발급, 신청서 설정, 오프라인 출석과 제출 자료",
    "",
    "## 업무별 안내",
    "",
    "- [회원 웹에서 QR을 발급하고 키오스크에서 출석하는 방법](" + guide.url + "#check-in)",
    "- [행사 신청, 대관, 물품 대여 설정](" + guide.url + "#forms)",
    "- [기관별 실적 집계와 제출 서식](" + guide.url + "#reports)",
    "",
    "화면과 수치는 예시입니다. 지원 기능과 비용은 가격 안내를 기준으로 확인하세요.",
    "",
  ];
  return new Response(lines.join("\n"), {headers:{"Content-Type":"text/plain; charset=utf-8"}});
}
