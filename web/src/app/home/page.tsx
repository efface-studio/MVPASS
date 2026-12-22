import type { Metadata } from "next";
import { connection } from "next/server";
import { Plus } from "lucide-react";
import { AttendanceScene } from "@/components/home/AttendanceScene";
import { ApplicationScene } from "@/components/home/ApplicationScene";
import { EnrollmentScene } from "@/components/home/EnrollmentScene";
import { ConsoleTour } from "@/components/home/ConsoleTour";
import { KioskScene } from "@/components/home/KioskScene";
import { SiteFooter, slogan } from "@/components/home/SiteFooter";
import { TabletScene } from "@/components/home/TabletScene";
import { ServiceIntro } from "@/components/home/ServiceIntro";
import { SiteHeader } from "@/components/home/SiteHeader";
import "../home.css";

const title = "MVPASSㅣ두 손 가볍게. Just show up.";
const description = "QR과 얼굴인식으로 출석하고, 행사 신청부터 장소 대관과 물품 대여까지 한곳에서 관리하세요.";
const logo = {
  url: "https://mvpass.kr/product/mvpass-share.png",
  width: 1200, height: 630, type: "image/png", alt: "MVPASS 로고",
};

export const metadata: Metadata = {
  title, description,
  openGraph: {
    type: "website", url: "https://mvpass.kr/", siteName: "MVPASS", locale: "ko_KR",
    title, description, images: [logo],
  },
  twitter: {card: "summary_large_image", title, description, images: [logo]},
};

const questions = [
  ["휴대폰으로 QR 출석은 어떻게 하나요?",
   "회원 웹에 로그인하고 오른쪽 아래 ‘QR 코드 생성’을 누르세요. 휴대폰 화면에 뜬 QR 코드를 키오스크 카메라에 보여 주면 출석이 기록돼요. 베이직부터 모든 등급에서 쓸 수 있어요."],
  ["행사 신청을 받으면 참가자 정보는 어디서 보나요?",
   "관리자 페이지에서 ‘행사 신청’을 열고 행사를 선택하세요. 행사별 명단에서 참가자가 남긴 답변을 보고, 선택형 질문은 항목별 응답 수를 비교할 수 있어요."],
  ["회원가입과 신청서에 서로 다른 질문을 넣을 수 있나요?",
   "네. 관리자가 양식마다 질문과 순서, 필수 여부를 정할 수 있어요. 예를 들어 회원가입에는 소속을, 대관 신청에는 필요한 장비를, 행사 참가 신청에는 관심 분야를 물어볼 수 있어요."],
  ["인터넷이 끊겨도 출석이 되나요?",
   "오프라인 출석을 허용한 지점에서는 기기에 저장된 권한이 유효한 동안 얼굴인식으로 출석할 수 있어요. 기록은 연결이 복구되면 전송돼요. QR 출석과 예약 확인, 신청 접수에는 인터넷 연결이 필요해요."],
  ["얼굴 사진이 관리자에게 보이나요?",
   "사진이나 카메라 영상은 서버로 전송하지 않아요. 기기에서 추출한 얼굴 특징값은 서버에서 사용자 정보와 분리해 암호화해요. 관리자는 이름과 소속, 출석·예약 내역을 확인할 수 있지만 얼굴 사진이나 특징값은 볼 수 없어요.", "privacy"],
  ["기관에서 쓰는 양식으로 자료를 출력할 수 있나요?",
   "지정 서식 PDF 출력은 모든 등급에서, 지정 서식 Excel 출력은 스탠다드부터 맞춤 제작할 수 있어요."],
  ["우리 기관에 필요한 기능을 추가할 수 있나요?",
   "네. 소개한 화면과 기능은 예시예요. 회원가입과 신청서 항목은 관리자가 직접 바꿀 수 있고, 새로운 기능이나 기관만의 업무 절차는 협의 후 추가할 수 있어요."],
  ["구매 비용과 유지보수비는 어떻게 다른가요?",
   <>구매 비용은 처음 도입할 때 내는 금액이고, 유지보수비는 도입 후 서비스 관리와 정기 점검에 드는 비용이에요. 서버비는 별도로 청구돼요. 등급별 기능과 금액은 <a href="/pricing">가격 안내</a>에서 확인하세요. 부가세는 별도예요.</>],
] as const;

export default async function Home() {
  await connection();
  return <div className="mp-site">
    <a className="skip" href="#start">본문으로 이동</a>
    <SiteHeader />
    <main>
      <KioskScene>{slogan}</KioskScene>
      <ServiceIntro/>
      <TabletScene/>
      <ApplicationScene/>
      <ConsoleTour/>
      <AttendanceScene/>
      <EnrollmentScene/>
      <div className="mp-reading-edge" aria-hidden="true"/>
      <section id="faq" className="mp-faq mp-frame" aria-labelledby="faq-title">
        <h2 id="faq-title">자주 묻는 질문</h2>
        <div>{questions.map(([title, text, answerId]) =>
          <details key={title} name="questions">
            <summary>{title}<Plus size={24} strokeWidth={1.7} aria-hidden="true"/></summary>
            <p id={answerId}>{text}</p>
          </details>)}</div>
      </section>
    </main>
    <SiteFooter/>
  </div>;
}
