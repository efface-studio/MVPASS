import { ArrowUpRight } from "lucide-react";

const plans = [
  { name: "베이직", audience: "한 지점에서 출석과 방문을 관리할 때", purchase: 100000, monthly: 30000 },
  { name: "스탠다드", audience: "장소 대관과 물품 대여까지 관리할 때", purchase: 300000, monthly: 90000 },
  { name: "기관·단체·센터", audience: "사용 중인 제출 양식에 맞춰 Excel·PDF 출력 기능이 필요할 때", purchase: null, monthly: null },
] as const;

const documentInquiry = "mailto:contact@efface.dev?subject="+encodeURIComponent("MovePass 제출 양식 맞춤 제작 문의")+
  "&body="+encodeURIComponent("기관·단체·센터명\n필요한 자료 (예: 월별 출석부, 대관 현황, 방문대장, 대여대장)\n출력 형식 (Excel 또는 PDF)\n\n개인정보를 지운 빈 양식을 첨부해 주세요.");

const won = new Intl.NumberFormat("ko-KR");

function amount(value: number | null, preview: boolean) {
  return value !== null && preview ? <>{won.format(value)}<span>원</span></> : "별도 협의";
}

export function Pricing() {
  // Preview amounts never become an unapproved public price list.
  const preview = process.env.NODE_ENV === "development";
  return <section className="mp-pricing mp-frame" id="pricing" aria-labelledby="pricing-title">
    <h2 id="pricing-title">서비스 구매와 유지보수</h2>
    <p>MovePass는 도입할 때 한 번 구매해요.<br/>이후 서버 관리와 정기 점검 비용은 유지보수비로 청구해요.</p>
    <div className="mp-plans">
      {plans.map(({name, audience, purchase, monthly}) => <article key={name}>
        <h3>{name}</h3>
        <p>{audience}</p>
        <dl>
          <div><dt>구매비 (1회)</dt><dd>{amount(purchase, preview)}</dd></div>
          <div><dt>월 유지보수비</dt><dd>{amount(monthly, preview)}</dd></div>
        </dl>
        <a href={"mailto:contact@efface.dev?subject=" + encodeURIComponent("MovePass " + name + " 도입 문의")}>
          {name} 문의 <ArrowUpRight size={17} aria-hidden/>
        </a>
      </article>)}
    </div>
    <div className="mp-documents">
      <h3>사용하시던 제출 양식이 있나요?</h3>
      <div>
        <p>기관·단체·센터에서 쓰는 빈 양식을 보내 주세요. 출석부, 대관 현황, 방문대장, 물품 대여대장을 기존 항목과 결재란에 맞춰 Excel이나 PDF로 출력할 수 있도록 제작해 드려요.</p>
        <a href={documentInquiry}>양식 맞춤 제작 문의 <ArrowUpRight size={17} aria-hidden/></a>
      </div>
    </div>
    <div className="mp-terms">
      {preview && <p>시안용 예시 금액입니다. 구매비와 유지보수 범위, 부가세 포함 여부는 견적에서 확인해 주세요.</p>}
      <p>장비 구매나 출장 설치가 필요하면 도입 문의 시 함께 알려 주세요.</p>
    </div>
  </section>;
}
