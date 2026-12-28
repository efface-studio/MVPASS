import { contactLink, planCodes } from "./contactLink";
import { Customization } from "./Customization";
import { ArrowUpRight, Check, X } from "lucide-react";
import { PlanOverview } from "./PlanOverview";
import { monthlyCare, plans, websiteFees } from "./plans";

const costs = [
  ["purchase","일시 구매",0],
  ["split12","1년 분납",12],
  ["split36","3년 분납",36],
] as const;

const documentInquiry = contactLink("ko", {interests:["reports"]});

const coverage = {
  basic: [true, true, true],
  standard: [false, true, true],
  institution: [false, false, true],
  excel: [false, "맞춤 제작", "맞춤 제작"],
  pdf: ["맞춤 제작", "맞춤 제작", "맞춤 제작"],
  separate: ["별도 협의", "별도 협의", "별도 협의"],
} as const;

type Benefit = (typeof coverage)[keyof typeof coverage][number];
type FeatureGroup = { title: string; rows: readonly (readonly [string, keyof typeof coverage])[] };

const features = [
  { title: "출석과 예약", rows: [
    ["QR 출석", "basic"],
    ["키오스크 회원 로그인·출석", "basic"],
    ["담당자 수동 출석 처리", "basic"],
    ["회원·비회원 입퇴장과 단체 인원 접수", "standard"],
    ["서비스 예약 등록·취소", "standard"],
    ["담당자 예약 확인과 중복 이용 방지", "standard"],
    ["키오스크 얼굴 등록", "institution"],
    ["얼굴인식 출석 인증", "institution"],
    ["얼굴인식 예약 이용 인증", "institution"],
    ["얼굴인식 후 이름·소속 표시", "institution"],
    ["등록한 얼굴 정보의 기기 간 동기화", "institution"],
    ["오프라인 얼굴인식 출석 기록 동기화", "institution"],
  ]},
  { title: "행사 신청", rows: [
    ["행사 신청 링크 발급", "basic"],
    ["키오스크 현장 참가 신청", "basic"],
    ["행사별 수집 항목 설정", "basic"],
    ["참가자 명단·응답과 참석 확인", "basic"],
    ["대기 순번 자동 배정과 단체 참석 집계", "standard"],
  ]},
  { title: "장소 대관", rows: [
    ["대관 장소와 정원 설정", "standard"],
    ["온라인·현장 대관 신청", "standard"],
    ["빈 장소 현장 즉시 이용", "standard"],
    ["요일별 운영 시간·휴관·예약 및 취소 마감 설정", "standard"],
    ["시간 중복·인원 초과 확인", "standard"],
    ["대관 승인과 사용 시작·종료", "standard"],
    ["예약 규칙 점검과 다음 가능 시간 찾기", "standard"],
  ]},
  { title: "물품 대여", rows: [
    ["대여 물품·보유 수량 관리", "standard"],
    ["회원 전용·수령 기한·연계 물품·셀프 대여 설정", "standard"],
    ["기간별 대여 가능 수량 확인", "standard"],
    ["대여 승인과 반납 처리", "standard"],
    ["미반납·반납 지연 확인", "standard"],
    ["수령 대기·미수령 만료와 반납 임박 확인", "standard"],
  ]},
  { title: "운영과 보안", rows: [
    ["사업장·사용자 관리", "basic"],
    ["키오스크 연결 상태 확인", "basic"],
    ["관리자 권한 구분과 감사 기록", "basic"],
    ["여러 지점 통합 관리", "standard"],
  ]},
  { title: "기록과 제출 자료", rows: [
    ["출석 기록 Excel 다운로드", "basic"],
    ["예약 이용 내역 Excel 다운로드", "standard"],
    ["지정 서식 Excel 출력 기능", "excel"],
    ["지정 서식 PDF 출력 기능", "pdf"],
  ]},
  { title: "유지보수와 설치", rows: [
    ["서버 관리와 정기 점검", "basic"],
    ["키오스크 장비 구매·출장 설치", "separate"],
  ]},
] as const satisfies readonly FeatureGroup[];

function differs(level: keyof typeof coverage) {
  const items = coverage[level];
  return items.some((item)=>item!==items[0]);
}

function Coverage({ value }: { value: Benefit }) {
  if (typeof value === "string") return <span className="mp-tailored">{value}</span>;
  return <span className={value ? "mp-has" : "mp-omits"}>
    {value ? <Check aria-hidden/> : <X aria-hidden/>}
    <span className="sr-only">{value ? "포함" : "미포함"}</span>
  </span>;
}

const won = new Intl.NumberFormat("ko-KR");

function WebsiteOption() {
  const inquiry = contactLink("ko", {interests:["website"]});
  return <aside className="mp-website" aria-label="기관 홈페이지 제작 선택 상품">
    <div className="mp-option">
      <header><span>선택 상품</span><h2>기관 홈페이지</h2></header>
      <div>
        <strong>기본 구축비 무료</strong>
        <p>기관의 홈페이지에서 받은 대관, 행사, 대여 신청을 MovePass 관리자가 바로 확인해요.</p>
        <dl>
          <div><dt>1년 약정</dt><dd>월 {won.format(websiteFees[12])}원</dd></div>
          <div><dt>3년 약정</dt><dd>월 {won.format(websiteFees[36])}원</dd></div>
        </dl>
        <p>홈페이지를 함께 만들 때만 위 비용이 월 유지보수비에 추가돼요.</p>
        <a href={inquiry}>홈페이지 제작 문의 <ArrowUpRight size={16} aria-hidden/></a>
      </div>
    </div>
    <section className="mp-option-detail" aria-labelledby="website-option-title">
      <h3 id="website-option-title">제작 방식에 따른 비용 비교</h3>
      <table aria-label="홈페이지 제작 방식에 따른 비용 예시">
        <colgroup><col/><col/><col/></colgroup>
        <thead><tr><th scope="col">비교 항목</th><th scope="col">별도 제작</th><th scope="col">MovePass 연동</th></tr></thead>
        <tbody>
          <tr><th scope="row">구축비</th><td>1,000만~<wbr/>2,000만 원</td><td>기본 무료</td></tr>
          <tr><th scope="row">유지관리</th><td>연 150만~<wbr/>400만 원</td><td>연 {won.format(websiteFees[36]*12/10000)}만 원<small>3년 약정 기준</small></td></tr>
          <tr><th scope="row">추가 개발</th><td>회당 400만~<wbr/>800만 원</td><td>기본 기능 개선 포함</td></tr>
          <tr><th scope="row">신청 관리</th><td>별도 관리자</td><td>MovePass 통합 관리</td></tr>
        </tbody>
      </table>
      <p>별도 제작 비용은 비교를 위한 예시로 업체와 개발 범위에 따라 달라져요.</p>
      <h4>제작 범위</h4>
      <ul>
        {["기관 소개","사업 안내","프로그램 안내·신청","장소 대관 신청","행사 신청","물품 대여 신청","공지사항","이용자 관리","메인 화면 관리","배너 관리","게시판 관리","콘텐츠 관리"].map(item=><li key={item}>{item}</li>)}
      </ul>
      <p>정기 업데이트와 기본 기능 개선은 유지보수비에 포함돼요. 기관 전용 기능 개발은 범위를 확인한 후 별도로 견적을 드려요.</p>
    </section>
  </aside>;
}

export function Pricing() {
  return <section className="mp-pricing mp-frame" id="pricing" aria-labelledby="pricing-title">
    <PlanOverview/>
    <div className="mp-comparison" id="features">
      <div className="mp-compare-head">
        <h2>등급별 기능 비교</h2>
        <label><input type="checkbox"/>차이가 있는 기능만 보기</label>
      </div>
      <div className="mp-plan-key">
        <p>얼굴 등록과 얼굴인식 인증은 기관·단체·센터 등급에서만 제공해요.</p>
        <small>예시 금액 · 부가세(VAT) 별도</small>
        <span><Check aria-hidden/>포함</span><span className="mp-omits"><X aria-hidden/>미포함</span>
      </div>
      <table className="mp-plans" aria-label="등급별 구매 비용 및 기능 비교">
        <colgroup><col/><col/><col/><col/></colgroup>
        <thead><tr>
          <th scope="col">등급별 비교</th>
          {plans.map(({name, summary})=><th scope="col" key={name}>
            {name==="기관·단체·센터" ? <>기관·단체·<wbr/>센터</> : name}
            <small>{summary}</small>
          </th>)}
        </tr></thead>
        <tbody className="mp-costs">
          {costs.map(([key,title,months])=><tr key={key}>
            <th scope="row">{title}</th>
            {plans.map(plan=><td key={plan.name}>
              {won.format(plan[key])}<span>{key==="purchase"?"원":"원/월"}</span>
              {months>0 && <small>총 {won.format(plan[key]*months)}원</small>}
            </td>)}
          </tr>)}
          <tr className="mp-care">
            <th scope="row">유지보수 <span>1년·3년 약정</span><small>서버비 별도</small></th>
            {plans.map(plan=><td key={plan.name}>{won.format(monthlyCare)}<span>원/월</span></td>)}
          </tr>
        </tbody>
        {features.map(group=><tbody key={group.title} aria-label={group.title} className={group.rows.some(([,level])=>differs(level)) ? undefined : "mp-same"}>
          <tr><th scope="rowgroup" colSpan={4}>{group.title}</th></tr>
          {group.rows.map(([label, level]) => <tr key={label} className={differs(level) ? "mp-feature" : "mp-feature mp-same"}>
            <th scope="row">{label}</th>
            {coverage[level].map((value, i) => <td key={plans[i]?.name}><Coverage value={value}/></td>)}
          </tr>)}
        </tbody>)}
        <tfoot><tr><th scope="row">도입 문의</th>{plans.map(({name},index)=><td key={name}>
          <a href={contactLink("ko",{plan:planCodes[index]})}
            aria-label={name+" 문의"}><span>{name} </span>문의<ArrowUpRight size={16} aria-hidden/></a>
        </td>)}</tr></tfoot>
      </table>
    </div>
    <WebsiteOption/>
    <section className="mp-documents">
      <h2>사용하시던 제출 양식이 있나요?</h2>
      <div>
        <p>베이직은 PDF, 스탠다드와 기관·단체·센터는 Excel과 PDF 두 가지 형식으로 맞춤 제작해 드려요.</p>
        <p>문의에 필요한 양식의 이름과 항목을 적어 주세요. 상담할 때 개인정보를 지운 빈 양식으로 결재란과 출력 위치를 확인해요.</p>
        <a href={documentInquiry}>양식 맞춤 제작 문의 <ArrowUpRight size={17} aria-hidden/></a>
      </div>
    </section>
    <section className="mp-documents">
      <h2>우리 기관에 맞춰 바꿀 수 있나요?</h2>
      <Customization/>
    </section>
    <div className="mp-terms">
      <p>서비스 구매비, 유지보수비와 홈페이지 선택 상품은 모두 부가세(VAT) 별도입니다. 서버비는 유지보수비에 포함되지 않습니다.</p>
      <p>분납 총액은 월 납부액에 12개월 또는 36개월을 곱한 예시 금액이며 유지보수비와 서버비는 포함되지 않습니다. 최종 제공 범위와 장비 구매·출장 설치 비용은 견적에서 확인해 주세요.</p>
    </div>
  </section>;
}
