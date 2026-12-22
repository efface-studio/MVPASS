import { connection } from "next/server";
import { Plus } from "lucide-react";
import { AttendanceScene } from "@/components/home/AttendanceScene";
import { ApplicationScene } from "@/components/home/ApplicationScene";
import { EnrollmentScene } from "@/components/home/EnrollmentScene";
import { ConsoleTour } from "@/components/home/ConsoleTour";
import { KioskScene } from "@/components/home/KioskScene";
import { SiteFooter, slogan } from "@/components/home/SiteFooter";
import { PhoneScene } from "@/components/home/PhoneScene";
import { TabletScene } from "@/components/home/TabletScene";
import { SiteHeader } from "@/components/home/SiteHeader";
import "../home.css";

const questions = [
  ["얼굴 등록과 얼굴인식 인증은 어떤 등급에서 쓸 수 있나요?",
   "기관·단체·센터 등급에서만 얼굴을 등록하고 출석과 예약 이용을 얼굴인식으로 인증할 수 있어요. QR 출석과 담당자 수동 출석은 베이직부터 모든 등급에서 이용할 수 있어요."],
  ["처음 얼굴을 등록할 때는 어떻게 하나요?",
   "담당자가 키오스크에서 관리자 키를 입력하면 등록을 시작할 수 있어요. 이름과 소속을 입력하고 동의 항목을 확인한 뒤, 화면의 화살표를 따라 정면과 양옆을 촬영하세요. 등록이 끝나면 다음 출석부터는 담당자 키가 필요 없어요."],
  ["얼굴 사진이 관리자에게 보이나요?",
   "사진이나 카메라 영상은 서버로 전송하지 않아요. 기기에서 추출한 얼굴 특징값은 서버에서 사용자 정보와 분리해 암호화해요. 관리자는 이름과 소속, 출석·예약 내역을 확인할 수 있지만 얼굴 사진이나 특징값은 볼 수 없어요."],
  ["다른 기기에서도 출석할 수 있나요?",
   "사업장에 등록한 얼굴 특징값은 같은 지점에서 승인한 호환 기기에만 동기화돼요. 기기마다 직접 얼굴을 비교하므로, 호환되지 않는 인식 모델을 쓰거나 기기에만 등록한 경우에는 별도 등록이 필요할 수 있어요."],
  ["얼굴을 등록하지 않고도 출석할 수 있나요?",
   "네. 회원 웹에 로그인한 뒤 오른쪽 아래 ‘QR 코드 생성’을 누르세요. 휴대폰에 뜬 QR을 출석 기기에 보여 주면 돼요. 모든 등급에서 이용할 수 있어요. 담당자가 본인을 확인하고 관리자 화면에서 직접 출석을 기록할 수도 있어요."],
  ["예약 이용은 출석과 어떻게 다른가요?",
   "출석은 같은 지점에서 한국 시간 기준 하루 한 번 기록돼요. 예약 이용은 별도로 등록한 예약 시간과 이용 여부를 온라인으로 확인해요. 이미 사용한 예약은 다시 처리되지 않아요. 예약 확인에는 예약용 단말 또는 관리자 화면을 사용해 주세요."],
  ["인터넷이 끊기면 어떻게 되나요?",
   "오프라인 출석을 허용한 지점에서는 마지막으로 받은 권한이 유효한 동안에만 출석할 수 있어요. 기기에 남은 기록은 연결이 복구되면 전송돼요. 권한이 만료됐거나 예약 이용을 확인하려면 서버에 연결해야 해요."],
] as const;

export default async function Home() {
  await connection();
  return <div className="mp-site">
    <a className="skip" href="#start">본문으로 이동</a>
    <SiteHeader />
    <main>
      <KioskScene>{slogan}</KioskScene>
      <ApplicationScene/>
      <AttendanceScene/>
      <TabletScene/>
      <EnrollmentScene/>
      <ConsoleTour/>
      <PhoneScene/>
      <div className="mp-reading-edge" aria-hidden="true"/>
      <section id="faq" className="mp-faq mp-frame" aria-labelledby="faq-title">
        <h2 id="faq-title">자주 묻는 질문</h2>
        <div>{questions.map(([title, text]) =>
          <details key={title} name="questions">
            <summary>{title}<Plus size={24} strokeWidth={1.7} aria-hidden="true"/></summary>
            <p>{text}</p>
          </details>)}</div>
      </section>
    </main>
    <SiteFooter/>
  </div>;
}
