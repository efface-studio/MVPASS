"use client";

import { useState } from "react";
import { ArrowUpRight, Calculator, ChevronDown } from "lucide-react";
import { monthlyCare, plans, websiteFees } from "./plans";

const options = [
  { label: "장소 대관", tier: 1 },
  { label: "물품 대여", tier: 1 },
  { label: "서비스 예약", tier: 1 },
  { label: "여러 지점 관리", tier: 1 },
  { label: "현장 입퇴장과 단체 접수", tier: 1 },
  { label: "행사 대기 순번", tier: 1 },
  { label: "지정 서식 Excel", tier: 1 },
  { label: "얼굴 등록·인증", tier: 2 },
] as const;

type Choice = (typeof options)[number];
const amount = (n:number)=>n.toLocaleString("ko-KR")+"원";

export function CostEstimate() {
  const [selected, choose] = useState<Choice[]>([]);
  const [months, term] = useState<12|36>(12);
  const [website, includeWebsite] = useState(false);
  const highest = selected.some(item=>item.tier===2) ? 2 : selected.length ? 1 : 0;
  const plan = plans[highest];
  const web = website ? websiteFees[months] : 0;
  const perMonth = monthlyCare + web;
  const installment = months===12 ? plan.split12 : plan.split36;
  const cash = plan.purchase + perMonth*months;
  const split = (installment+perMonth)*months;
  const years = months/12+"년";
  const features = ["QR·회원 로그인 출석", "행사 신청", "지정 서식 PDF", ...selected.map(item=>item.label)];
  const inquiry = [
    "MVPASS "+plan.name+" 도입 상담을 신청합니다.",
    "검토하는 기능  "+features.join(", "),
    "약정 기간  "+years,
    "기관 홈페이지  "+(website?"포함":"미포함"),
    "일시 구매 예상 합계  "+amount(cash),
    "분납 예상 합계  "+amount(split),
    "부가세와 서버비는 별도입니다.",
    "",
    "보유 기기와 운영 규모",
    "추가로 필요한 기능이나 서식",
  ].join("\n");

  return <details className="mp-estimate" id="estimate">
    <summary><Calculator aria-hidden/>필요한 기능으로 예상 비용 계산<ChevronDown aria-hidden/></summary>
    <div className="mp-estimate-body">
      <div>
        <fieldset>
          <legend>어떤 기능이 더 필요한가요?</legend>
          <p>QR·회원 로그인 출석, 행사 신청, 지정 서식 PDF는 모든 등급에 포함돼요.</p>
          <div className="mp-needs">
            {options.map(item=><label key={item.label}>
              <input type="checkbox" checked={selected.includes(item)}
                onChange={e=>choose(e.target.checked ? [...selected,item] : selected.filter(s=>s!==item))}/>
              {item.label}
            </label>)}
          </div>
        </fieldset>
        <fieldset>
          <legend>유지보수 약정 기간</legend>
          <div className="mp-period">
            {([12,36] as const).map(n=><label key={n}>
              <input type="radio" name="estimate-period" checked={months===n} onChange={()=>term(n)}/>
              {n/12}년
            </label>)}
          </div>
          <label><input type="checkbox" checked={website} onChange={e=>includeWebsite(e.target.checked)}/>
            기관 홈페이지 추가 <span>월 {amount(websiteFees[months])}</span>
          </label>
        </fieldset>
      </div>
      <section aria-label="예상 비용 결과">
        <div aria-live="polite" aria-atomic="true">
          <span>{years} 약정 기준 추천 등급</span>
          <h2>{plan.name}</h2>
          <p>{highest ? selected.filter(item=>item.tier===highest).map(item=>item.label).join(", ")+" 기능을 포함해요." : "기본 기능만 사용하는 경우에 적합해요."}</p>
          <dl>
            <div><dt>일시 구매</dt><dd>{amount(plan.purchase)}</dd></div>
            <div><dt>유지보수 월 {amount(monthlyCare)}</dt><dd>{amount(monthlyCare*months)}</dd></div>
            {website&&<div><dt>홈페이지 월 {amount(web)}</dt><dd>{amount(web*months)}</dd></div>}
            <div className="mp-estimate-total"><dt>일시 구매 시 {years} 합계</dt><dd>{amount(cash)}</dd></div>
            <div className="mp-estimate-total"><dt>분납 시 {years} 합계</dt><dd>{amount(split)}</dd></div>
          </dl>
          <p>분납 시 유지보수비{website?"와 홈페이지 비용":""}를 포함해 매월 {amount(installment+perMonth)}씩 {months}개월간 납부해요.</p>
        </div>
        <p><strong>부가세(VAT)와 서버비는 별도</strong>예요. 장비 구매, 출장 설치, 추가 개발 비용은 견적에서 확인해 주세요.</p>
        <a href={"mailto:contact@efface.dev?subject="+encodeURIComponent("MVPASS "+plan.name+" 도입 문의")+"&body="+encodeURIComponent(inquiry)}>
          선택한 조건으로 문의 <ArrowUpRight size={16} aria-hidden/>
        </a>
      </section>
    </div>
  </details>;
}
