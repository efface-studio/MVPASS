"use client";

import { useState } from "react";
import { ArrowUpRight, Calculator, ChevronDown } from "lucide-react";
import { words, type Language } from "@/lib/publicLocale";
import { planNames, monthlyCare, plans, websiteFees } from "./plans";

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


export function CostEstimate({lang="ko"}: {lang?:Language}) {
  const t=words(lang);
  const amount=(n:number)=>n.toLocaleString("ko-KR")+t("원"," KRW"," 韩元","ウォン");
  const names=[t("장소 대관","Rooms","场地","施設予約"),t("물품 대여","Equipment","借用","備品貸出"),
    t("서비스 예약","Bookings","预约","予約"),t("여러 지점 관리","Multiple locations","多分店","複数拠点"),
    t("현장 입퇴장과 단체 접수","Group visits","团体登记","団体受付"),t("행사 대기 순번","Waitlists","活动候补","キャンセル待ち"),
    t("지정 서식 Excel","Custom Excel","指定 Excel","指定Excel"),t("얼굴 등록·인증","Face check-in","人脸识别","顔認証")];
  const label=(item:Choice)=>names[options.indexOf(item)] ?? item.label;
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
  const years = months/12+t("년"," yr","年","年");
  const features = ["QR·회원 로그인 출석", "행사 신청", "지정 서식 PDF", ...selected.map(label)];
  const inquiry = lang!=="ko" ? [planNames(lang)[highest], years, ...selected.map(label), website ? "Website" : "", amount(cash), amount(split)].join("\n") : [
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
    <summary><Calculator aria-hidden/>{t("필요한 기능으로 예상 비용 계산", "Estimate your costs", "计算预计费用", "費用を試算する")}<ChevronDown aria-hidden/></summary>
    <div className="mp-estimate-body">
      <div>
        <fieldset>
          <legend>{t("어떤 기능이 더 필요한가요?", "Which features do you need?", "需要哪些功能？", "必要な機能は？")}</legend>
          <p>{t("QR·회원 로그인 출석, 행사 신청, 지정 서식 PDF는 모든 등급에 포함돼요.", "All plans include QR and ID check-in, events and custom PDFs.", "所有套餐均含扫码及账号签到、活动报名及指定 PDF。", "全プランでQR・ID受付、イベント、指定PDFに対応します。")}</p>
          <div className="mp-needs">
            {options.map(item=><label key={label(item)}>
              <input type="checkbox" checked={selected.includes(item)}
                onChange={e=>choose(e.target.checked ? [...selected,item] : selected.filter(s=>s!==item))}/>
              {label(item)}
            </label>)}
          </div>
        </fieldset>
        <fieldset>
          <legend>{t("유지보수 약정 기간", "Maintenance term", "维护期限", "保守契約期間")}</legend>
          <div className="mp-period">
            {([12,36] as const).map(n=><label key={n}>
              <input type="radio" name="estimate-period" checked={months===n} onChange={()=>term(n)}/>
              {n/12}{t("년"," yr","年","年")}
            </label>)}
          </div>
          <label><input type="checkbox" checked={website} onChange={e=>includeWebsite(e.target.checked)}/>
            {t("기관 홈페이지 추가 ", "Add a website · ", "添加网站 · ", "サイト追加 · ")}<span>{t("월 ","Monthly ","每月 ","月 ")}{amount(websiteFees[months])}</span>
          </label>
        </fieldset>
      </div>
      <section aria-label={t("예상 비용 결과","Estimate","费用估算","見積もり")}>
        <div aria-live="polite" aria-atomic="true">
          <span>{years} {t("약정 기준 추천 등급", "recommended plan", "推荐方案", "おすすめプラン")}</span>
          <h2>{planNames(lang)[highest]}</h2>
          <p>{highest ? selected.filter(item=>item.tier===highest).map(label).join(", ")+t(" 기능을 포함해요.","","","") : t("기본 기능만 사용하는 경우에 적합해요.","Includes the essentials.","包含基本功能。","基本機能を含みます。")}</p>
          <dl>
            <div><dt>{t("일시 구매","Purchase","购买","購入")}</dt><dd>{amount(plan.purchase)}</dd></div>
            <div><dt>{t("유지보수 월 ", "Monthly maintenance ", "每月维护费 ", "月額保守費 ")}{amount(monthlyCare)}</dt><dd>{amount(monthlyCare*months)}</dd></div>
            {website&&<div><dt>{t("홈페이지 월 ", "Monthly website ", "网站月费 ", "サイト月額 ")}{amount(web)}</dt><dd>{amount(web*months)}</dd></div>}
            <div className="mp-estimate-total"><dt>{t("일시 구매 시 ", "Upfront · ", "一次性付款 · ", "一括 · ")}{years}{t(" 합계"," total","总计","合計")}</dt><dd>{amount(cash)}</dd></div>
            <div className="mp-estimate-total"><dt>{t("분납 시 ","Installments · ","分期 · ","分割 · ")}{years}{t(" 합계"," total","总计","合計")}</dt><dd>{amount(split)}</dd></div>
          </dl>
          {lang==="ko"?<p>분납 시 유지보수비{website?"와 홈페이지 비용":""}를 포함해 매월 {amount(installment+perMonth)}씩 {months}개월간 납부해요.</p>:<p>{amount(installment+perMonth)} × {months} {t("","months","个月","か月")}</p>}
        </div>
        {lang==="ko"?<p><strong>부가세(VAT)와 서버비는 별도</strong>예요. 장비 구매, 출장 설치, 추가 개발 비용은 견적에서 확인해 주세요.</p>:<p>{t("","VAT, hosting, hardware, setup and custom development are separate.","增值税、服务器、设备、安装和定制开发费用另计。","税、サーバー、機器、設置、追加開発は別料金です。")}</p>}
        <a href={"mailto:contact@efface.dev?subject="+encodeURIComponent("MVPASS "+plan.name+" 도입 문의")+"&body="+encodeURIComponent(inquiry)}>
          {t("선택한 조건으로 문의 ", "Request a quote", "咨询报价", "見積もり依頼")}<ArrowUpRight size={16} aria-hidden/>
        </a>
      </section>
    </div>
  </details>;
}
