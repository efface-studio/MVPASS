import { ArrowRight, ArrowUpRight } from "lucide-react";
import { connection } from "next/server";
import { PublicData } from "@/components/home/PublicData";
import { SiteFooter } from "@/components/home/SiteFooter";
import { SiteHeader } from "@/components/home/SiteHeader";
import { publicMetadata } from "@/lib/publicSite";
import "../home.css";
import "./guide.css";

export const metadata = publicMetadata("guide");

const topics = [
  ["check-in", "출석 방식과 기기"],
  ["forms", "신청 항목 설정"],
  ["reports", "실적 보고와 제출 서식"],
  ["plans", "도입 전 확인 사항"],
] as const;

export default async function Guide() {
  await connection();
  return <div className="mp-site">
    <a className="skip" href="#guide">본문으로 이동</a>
    <PublicData page="guide"/>
    <SiteHeader page="guide"/>
    <div className="mp-reading-edge" aria-hidden="true"/>
    <main id="guide" className="mp-frame mp-handbook">
      <header>
        <h1>무브패스 도입 가이드</h1>
        <p>청소년센터에서 하루의 출석을 기록하고 분기 실적을 제출하기까지, <br/>
          담당자가 미리 정해 두면 좋은 사항을 모았습니다.</p>
      </header>
      <div>
        <nav aria-label="도입 가이드 목차">
          {topics.map(([id, title], i) => <a key={id} href={"#" + id}>
            <span aria-hidden>0{i+1}</span>{title}
          </a>)}
        </nav>
        <article aria-label="기관 운영 예시">
          <section id="check-in">
            <h2>출석에 어떤 기기가 필요한가요?</h2>
            <p>회원은 휴대폰에서 QR 코드를 만들고, 입구에 둔 태블릿이나 스마트폰으로 코드를 읽습니다. 호환되는 기기가 있다면 전용 키오스크를 따로 구매할 필요가 없습니다.</p>
            <ol>
              <li>회원이 휴대폰에서 회원 웹에 로그인합니다.</li>
              <li>오른쪽 아래 <strong>QR 코드 생성</strong>을 누릅니다.</li>
              <li>인터넷에 연결된 키오스크 카메라에 코드를 보여 주고 출석 완료 화면을 확인합니다.</li>
            </ol>
            <p>얼굴인식을 이용할 때는 처음 한 번 얼굴을 등록합니다. 이후에는 키오스크에서 얼굴인식을 선택하고 카메라를 바라보면 됩니다.</p>
            <a href="/home#tablets">기기별 권장 사양 보기<ArrowRight aria-hidden/></a>
            <a href="/home#member-login">QR 출석 시연 보기<ArrowRight aria-hidden/></a>
          </section>
          <section id="forms">
            <h2>어떤 정보를 신청서에 넣을까요?</h2>
            <p>먼저 실적 보고에 필요한 항목을 정하세요. 행사별 연령대만 집계한다면 생년월일을 입력받는 대신 연령 구간을 선택하도록 설정할 수 있습니다.</p>
            <dl>
              <div><dt>회원가입</dt><dd>센터에서 회원을 구분하는 데 필요한 소속이나 이용 구분을 설정합니다.</dd></div>
              <div><dt>행사 신청</dt><dd>로봇 만들기 체험은 정원을 24명으로 정하고, 참가자에게 연령 구간을 묻습니다. 담당자는 행사별 명단과 선택지별 응답 수를 확인합니다.</dd></div>
              <div><dt>장소 대관</dt><dd>세미나실 정원이 16명이면 이용 시간과 인원을 받고, 추가로 필요한 장비를 묻습니다.</dd></div>
              <div><dt>물품 대여</dt><dd>무선 마이크 8개를 등록한 뒤 대여 기간과 수량을 받습니다. 반납 예정일을 기준으로 재고를 확인합니다.</dd></div>
            </dl>
            <a href="/home#applications">신청 화면 보기<ArrowRight aria-hidden/></a>
          </section>
          <section id="reports">
            <h2>분기 실적은 어떻게 정리하나요?</h2>
            <p>출석과 대관은 이용 건수로, 행사 참여는 참석을 확인한 인원으로 구분하면 신청만 하고 오지 않은 사람을 실적에서 제외할 수 있습니다. 한 명이 여러 번 참여했다면 기관의 기준에 따라 실인원과 연인원을 구분하세요.</p>
            <p>예를 들어 4분기 보고서에는 10월부터 12월까지의 월별 건수와 합계를 넣습니다. 숫자를 검토하거나 다시 계산할 때는 Excel, 서식을 유지해 제출할 때는 PDF를 선택합니다.</p>
            <p>기관이 지정한 PDF 서식은 모든 등급에서, Excel 서식은 스탠다드부터 맞춤 제작할 수 있습니다. 서식에 들어갈 항목과 집계 기준은 도입 시 협의합니다.</p>
            <a href="/home#overview">Excel·PDF 예시 보기<ArrowRight aria-hidden/></a>
          </section>
          <section id="plans">
            <h2>도입 전에 무엇을 준비하면 될까요?</h2>
            <p>설치할 기기의 모델명, 운영할 장소와 물품 목록, 행사 신청서와 제출용 빈 서식을 준비하세요. 문의할 때는 실제 회원의 이름이나 연락처가 없는 자료를 사용해 주세요.</p>
            <p>QR 출석과 행사 신청은 베이직부터, 장소 대관과 물품 대여는 스탠다드부터 지원합니다. 얼굴 등록과 얼굴인식 인증은 기관·단체·센터 등급에서 이용할 수 있습니다.</p>
            <p>소개한 화면과 수치는 예시입니다. 신청 항목은 직접 바꿀 수 있고, 필요한 기능은 협의 후 추가할 수 있습니다.</p>
            <a href="/pricing">등급별 기능과 비용 비교<ArrowRight aria-hidden/></a>
            <a href={"mailto:contact@efface.dev?subject=" + encodeURIComponent("무브패스 도입 문의")}>도입 문의<ArrowUpRight aria-hidden/></a>
          </section>
        </article>
      </div>
    </main>
    <SiteFooter home="/home"/>
  </div>;
}
