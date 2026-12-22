import { ArrowUpRight } from "lucide-react";

const plans = [
  { name: "베이직", audience: "한 지점에서 출석을 관리할 때", setup: 100000, monthly: 30000 },
  { name: "스탠다드", audience: "여러 기기로 출석과 예약을 관리할 때", setup: 300000, monthly: 90000 },
  { name: "엔터프라이즈", audience: "여러 지점의 운영을 통합할 때", setup: null, monthly: null },
] as const;

const won = new Intl.NumberFormat("ko-KR");

function amount(value: number | null, preview: boolean) {
  return value !== null && preview ? <>{won.format(value)}<span>원</span></> : "별도 협의";
}

export function Pricing() {
  // Preview amounts never become an unapproved public price list.
  const preview = process.env.NODE_ENV === "development";
  return <section className="mp-pricing mp-frame" id="pricing" aria-labelledby="pricing-title">
    <h2 id="pricing-title">요금 안내</h2>
    <p>초기 설정비는 한 번, 유지보수비는 매월 납부해요.</p>
    <div className="mp-plans">
      {plans.map(({name, audience, setup, monthly}) => <article key={name}>
        <h3>{name}</h3>
        <p>{audience}</p>
        <dl>
          <div><dt>월 유지보수비</dt><dd>{amount(monthly, preview)}</dd></div>
          <div><dt>초기 설정비</dt><dd>{amount(setup, preview)}</dd></div>
        </dl>
        <a href={"mailto:contact@efface.dev?subject=" + encodeURIComponent("MovePass " + name + " 도입 문의")}>
          {name} 문의 <ArrowUpRight size={17} aria-hidden/>
        </a>
      </article>)}
    </div>
    <div className="mp-terms">
      {preview && <p>시안용 예시 금액입니다. 실제 요금과 부가세 포함 여부는 견적에서 확인해 주세요.</p>}
      <p>장비 구매나 출장 설치가 필요하면 도입 문의 시 함께 알려 주세요.</p>
    </div>
  </section>;
}
