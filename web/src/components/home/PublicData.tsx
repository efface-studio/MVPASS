import { headers } from "next/headers";
import { brand, origin, publicPages, publisher, handbooks, shareImage, type PublicPage } from "@/lib/publicSite";
import { monthlyCare, plans } from "./plans";

type Question = readonly [string, string, string];
type Props = { page: "home"; questions: readonly Question[] } | { page: Exclude<PublicPage, "home"> };

const org = { "@id": origin + "/#organization" };
const representative = { "@id": origin + "/guide#representative" };
const site = { "@id": origin + "/#website" };
const service = { "@id": origin + "/#service" };

export async function PublicData(props: Props) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const {url, title, description} = publicPages[props.page];
  const parents = props.page in handbooks ? [publicPages.home, publicPages.guide] : [publicPages.home];
  const content = props.page === "home" ? {
    hasPart: {
      "@type":"FAQPage", "@id":url + "#faq", name:"자주 묻는 질문", inLanguage:"ko-KR",
      mainEntity: props.questions.map(([name, text, id]) => ({
        "@type":"Question", name, url:url + "#" + id, acceptedAnswer:{"@type":"Answer", text},
      })),
    },
  } : {
    breadcrumb: {
      "@type":"BreadcrumbList",
      itemListElement: [...parents, publicPages[props.page]].map((item, i) => ({
        "@type":"ListItem", position:i+1, name:i ? item.label : brand, item:item.url,
      })),
    },
  };
  const graph = [
    {
      "@type":"Organization", ...org, name:publisher.name, alternateName:publisher.alias,
      email:publisher.email, member:representative,
    },
    {
      "@type":"Person", ...representative, name:publisher.representative,
      jobTitle:"대표자", worksFor:org,
    },
    {
      "@type":"WebSite", ...site, url:publicPages.home.url, name:brand, alternateName:["무브패스","MovePass"],
      inLanguage:"ko-KR", publisher:org,
    },
    {
      "@type":"Service", ...service, name:brand, alternateName:["무브패스","MovePass"], provider:org,
      serviceType:["QR 출석","입출입 관리","행사 신청","장소 대관","물품 대여","실적 보고 자동화"], url:publicPages.home.url, description:publicPages.home.description,
      brand:{"@type":"Brand", name:brand, logo:shareImage.url},
    },
    {
      "@type":"WebPage", "@id":url + "#page", url, name:title, description, inLanguage:"ko-KR",
      isPartOf:site, about:service, publisher:org, ...content,
      ...(props.page === "pricing" ? {mainEntity: {
        "@type":"ItemList", name:"등급별 일시 구매 예시",
        itemListElement:plans.map((plan, i) => ({
          "@type":"ListItem", position:i+1, name:plan.name,
          description:plan.summary + ". 일시 구매 예시 " + plan.purchase.toLocaleString("ko-KR") +
            "원, 월 유지보수비 " + monthlyCare.toLocaleString("ko-KR") + "원. 서버비와 부가세 별도.",
        })),
      }} : {}),
    },
  ];
  const json = JSON.stringify({"@context":"https://schema.org", "@graph":graph}).replace(/</g, "\\u003c");
  return <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{__html:json}}/>;
}
