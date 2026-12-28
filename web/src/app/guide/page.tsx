import { contactLink } from "@/components/home/contactLink";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { connection } from "next/server";
import { kioskSystems } from "@/lib/install";
import { PublicData } from "@/components/home/PublicData";
import { SiteFooter } from "@/components/home/SiteFooter";
import { SiteHeader } from "@/components/home/SiteHeader";
import { homePath, handbooks, pricingPath, publicMetadata, publisher } from "@/lib/publicSite";
import "../home.css";
import "./guide.css";

export const metadata = publicMetadata("guide");

const topics = [
  ["check-in", "출석 방식과 기기"],
  ["forms", "신청 항목 설정"],
  ["booking", "대관·대여 규칙 점검"],
  ["desk", "입장과 반납 처리"],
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
        <p>무브패스(MovePass)는 청소년센터와 기관의 출석, 입출입 관리, 행사 접수와 실적 보고를 자동화하는 서비스입니다.</p>
        <nav id="work" className="mp-work-links" aria-label="업무별 안내">
          {Object.values(handbooks).map(({url,label}) =>
            <a key={url} href={new URL(url).pathname}>{label}<ArrowRight aria-hidden/></a>
          )}
        </nav>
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
            <p>가지고 있는 스마트폰이나 태블릿, Windows PC에 키오스크 앱을 설치할 수 있습니다. 기관 관리자 페이지에서 <strong>키오스크 → 앱 다운로드</strong>를 열고 설치할 기기에 맞는 링크나 QR 코드를 발급하세요.</p>
            <dl>
              <div><dt>Apple</dt><dd>{kioskSystems.ios}. Secure Enclave를 지원하는 아이폰이나 아이패드를 사전에 등록해야 합니다. 해당 기관용 앱이 준비되면 등록한 기기의 Safari에서 설치 링크를 엽니다.</dd></div>
              <div><dt>Android</dt><dd>{kioskSystems.android}. 하드웨어 기반 키 저장소를 지원하는 기기에서 APK를 설치합니다.</dd></div>
              <div><dt>Windows</dt><dd>{kioskSystems.windows}. ZIP 파일의 압축을 풀고 MVPASS.exe를 실행합니다. 회원 로그인, QR 출석과 현장 접수를 지원합니다. 얼굴인식은 지원하지 않습니다.</dd></div>
            </dl>
            <p>기관 관리자 페이지의 <strong>키오스크 → 계정 만들기</strong>에서 기기별 계정을 만드세요. 설치한 앱에서 <strong>키오스크 로그인</strong>을 누르고 해당 기기의 아이디와 비밀번호를 입력하면 사업장과 사용 가능한 서비스가 표시됩니다.</p>
            <h3>회원은 어떻게 출석하나요?</h3>
            <p>설치용 QR 코드는 앱을 받을 때만 씁니다. 출석하려면 회원 웹에서 개인 QR 코드를 발급하세요.</p>
            <ol>
              <li>회원이 휴대폰에서 회원 웹에 로그인합니다.</li>
              <li>이름이 표시된 곳에서 <strong>QR 생성</strong>을 누르고 남은 시간을 확인합니다.</li>
              <li>키오스크에서 <strong>QR 출석</strong>을 누르고 휴대폰 화면의 코드를 카메라에 보여 주세요. 출석 완료 화면을 확인합니다.</li>
            </ol>
            <p>Windows에서는 키보드 방식 USB QR 스캐너로도 회원 코드를 읽을 수 있습니다. 휴대폰이 없거나 카메라를 쓰기 어렵다면 키오스크에 <strong>회원 로그인</strong>이 표시되는지 확인하세요. 이 메뉴에서 회원 웹과 같은 아이디와 비밀번호로 출석할 수 있습니다. 회원 로그인과 QR 출석에는 인터넷 연결이 필요합니다.</p>
            <p>얼굴인식을 쓰려면 도입 전에 모바일 기기의 전면 카메라와 인식 모델이 호환되는지 확인하세요. 얼굴인식을 지원하는 단말에서 처음 한 번 얼굴을 등록하면 다음부터는 카메라를 바라보고 출석할 수 있습니다.</p>
            <a href={homePath+"#tablets"}>기기별 권장 사양 보기<ArrowRight aria-hidden/></a>
            <a href={new URL(handbooks["qr-attendance"].url).pathname}>QR 출석 방법 보기<ArrowRight aria-hidden/></a>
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
            <a href={homePath+"#console"}>관리자 화면 보기<ArrowRight aria-hidden/></a>
          </section>
          <section id="booking">
            <h2>접수를 열기 전에 예약 규칙을 시험해 볼 수 있나요?</h2>
            <p>예를 들어 연습실은 한 번에 2시간까지 대관하고, 이용이 끝나면 다음 팀을 위해 20분간 비워 두기로 했습니다. 금요일 오후 4시부터 6시까지 예약이 있다면 다음 팀은 언제 들어갈 수 있을까요?</p>
            <ol>
              <li>기관 관리자에서 연습실의 운영 시간과 최대 이용 시간, 이용 후 정리 시간을 설정합니다.</li>
              <li><strong>저장 전 점검</strong>에서 금요일 오후 6시를 입력합니다. 기존 예약과 정리 시간이 겹치는지 실제 일정으로 확인합니다. 점검한 내용은 예약으로 남지 않습니다.</li>
              <li>10분 단위로 예약을 받는다면 오후 6시 20분부터 이용할 수 있습니다. 운영 종료 전까지 이용 가능한 시간도 확인하세요.</li>
            </ol>
            <p>물품도 같은 방법으로 대여 가능한 수량을 확인합니다. 날짜를 다시 골라야 하는 신청자는 <strong>다음 가능 시간 찾기</strong>로 다음 날부터 이용 시간과 수량이 맞는 일정을 찾을 수 있습니다. 신청을 마칠 때 잔여 수량과 이용 자격을 다시 확인합니다.</p>
          </section>
          <section id="desk">
            <h2>입구와 대여 창구에서는 무엇을 확인하나요?</h2>
            <dl>
              <div><dt>단체 입장</dt><dd>입퇴장 설정에서 단체 입장을 켜세요. 비회원 일행의 이름이나 연락처를 하나씩 받지 않고 인원으로 접수합니다. 필요하면 연령대와 성별 인원도 기록합니다.</dd></div>
              <div><dt>행사 대기</dt><dd>행사에 대기 신청을 허용하면 정원이 찼을 때 순번을 받습니다. 취소로 자리가 나면 대기 순서와 남은 정원에 따라 배정합니다.</dd></div>
              <div><dt>반납 확인</dt><dd>운영 현황의 <strong>처리할 신청</strong>에서 수령 대기, 반납 임박, 반납 지연을 구분합니다. 카메라를 돌려받으면 해당 신청에서 물품과 수량을 확인하고 반납 처리합니다.</dd></div>
            </dl>
            <p>업무 목록에는 신청자의 이름과 연락처가 표시되지 않습니다. 담당자는 필요한 신청만 열어 상세 내역을 확인합니다.</p>
          </section>
          <section id="reports">
            <h2>분기 실적은 어떻게 정리하나요?</h2>
            <p>출석과 대관은 이용 건수로, 행사 참여는 참석을 확인한 인원으로 구분하면 신청만 하고 오지 않은 사람을 실적에서 제외할 수 있습니다. 한 명이 여러 번 참여했다면 기관의 기준에 따라 실인원과 연인원을 구분하세요.</p>
            <p>예를 들어 4분기 보고서에는 10월부터 12월까지의 월별 건수와 합계를 넣습니다. 숫자를 검토하거나 다시 계산할 때는 Excel, 서식을 유지해 제출할 때는 PDF를 선택합니다.</p>
            <p>기관이 지정한 PDF 서식은 모든 등급에서, Excel 서식은 스탠다드부터 맞춤 제작할 수 있습니다. 서식에 들어갈 항목과 집계 기준은 도입 시 협의합니다.</p>
            <a href={homePath+"#overview"}>Excel·PDF 예시 보기<ArrowRight aria-hidden/></a>
          </section>
          <section id="plans">
            <h2>도입 전에 무엇을 준비하면 될까요?</h2>
            <p>설치할 기기의 모델명, 운영할 장소와 물품 목록, 행사 신청서와 제출용 빈 서식을 준비하세요. 문의할 때는 실제 회원의 이름이나 연락처가 없는 자료를 사용해 주세요.</p>
            <p>QR 출석과 행사 신청은 베이직부터, 장소 대관과 물품 대여는 스탠다드부터 지원합니다. 얼굴 등록과 얼굴인식 인증은 기관·단체·센터 등급에서 이용할 수 있습니다.</p>
            <p>소개한 화면과 수치는 예시입니다. 신청 항목은 직접 바꿀 수 있고, 필요한 기능은 협의 후 추가할 수 있습니다.</p>
            <p>가격 안내에서 필요한 기능과 유지보수 기간을 고르면 추천 등급과 일시 구매·분납 예상 합계를 비교할 수 있습니다. 부가세와 서버비는 별도입니다.</p>
            <h3>무브패스는 누가 운영하나요?</h3>
            <p id="representative">운영사는 {publisher.name}({publisher.alias})이며 대표자는 {publisher.representative}입니다.
              서비스 이름은 Move와 Pass를 이어 쓴 MovePass(무브패스)입니다. 로고에는 Move를 MV로 줄여 MVPASS로 표시합니다.</p>
            <a href={pricingPath}>등급별 기능과 비용 비교<ArrowRight aria-hidden/></a>
            <a href={contactLink("ko")}>도입 문의<ArrowUpRight aria-hidden/></a>
          </section>
        </article>
      </div>
    </main>
    <SiteFooter home="/home"/>
  </div>;
}
