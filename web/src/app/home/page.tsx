import { connection } from "next/server";
import Image from "next/image";
import { Plus } from "lucide-react";
import { ConsoleTour } from "@/components/home/ConsoleTour";
import { KioskScene } from "@/components/home/KioskScene";
import { SiteHeader } from "@/components/home/SiteHeader";
import "../home.css";

const questions = [
  ["처음 방문한 사람은 어떻게 등록하나요?",
   "담당자가 키오스크에서 관리자 키를 입력하면 등록을 시작할 수 있어요. 이름과 소속을 입력하고 동의 항목을 확인한 뒤, 화면의 화살표를 따라 정면과 양옆을 촬영하세요. 등록이 끝나면 다음 출석부터는 담당자 키가 필요 없어요."],
  ["얼굴 사진이 관리자에게 보이나요?",
   "사진이나 카메라 영상은 관리자에게 전송되지 않아요. 기기 내 인식 방식에서는 얼굴을 비교하는 데 필요한 특징값도 해당 기기에만 암호화해 보관해요. 관리자 연동에 동의한 경우 이름, 소속과 출석 내역이 관리자 화면에 표시돼요."],
  ["얼굴을 등록하지 않고도 출석할 수 있나요?",
   "네. 담당자가 본인을 확인하고 관리자 화면에서 직접 기록할 수 있어요. 출석 내역에는 얼굴인식과 담당자 확인이 구분되어 표시돼요."],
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
      <KioskScene/>
      <section className="mp-kiosk mp-frame grid items-center" id="kiosk" aria-labelledby="kiosk-title">
        <div className="mp-portrait">
          <Image src="/product/check-in.webp" alt="기기를 바라보며 출석을 확인하는 이용자의 모습" width={1536} height={1024} unoptimized/>
        </div>
        <div className="mp-in-person">
          <h2 id="kiosk-title">처음 한 번만<br/>등록해 두세요.</h2>
          <p>이름과 소속을 입력하고, 화면 안내에 따라<br className="mp-break"/> 정면과 양옆을 차례로 보여 주세요.</p>
          <p>다음 방문부터는 출석하기를 누르고<br className="mp-break"/> 카메라를 바라보면 돼요.</p>
          <a href="#privacy">얼굴 정보는 어디에 보관하나요?</a>
        </div>
      </section>
      <ConsoleTour/>
      <section className="mp-privacy" id="privacy" aria-labelledby="privacy-title">
        <div className="mp-frame grid items-center">
          <div>
            <h2 id="privacy-title">얼굴은 기기에서 확인하고<br/>출석만 기록해요.</h2>
            <p>기기 내 인식으로 출석하면 얼굴 사진과 영상은<br className="mp-break"/> 서버에 보내지 않아요. 연동에 동의한 사람의 이름과<br className="mp-break"/> 소속, 출석 내역만 관리자에게 보여요.</p>
          </div>
          <div className="mp-phone">
            <Image src="/product/admin-mobile.webp" alt="모바일에서 지점별 출석 시각과 이용 내역을 확인하는 관리자 화면 예시" width={585} height={1266} unoptimized/>
          </div>
        </div>
      </section>
      <section id="faq" className="mp-faq mp-frame" aria-labelledby="faq-title">
        <h2 id="faq-title">자주 묻는 질문</h2>
        <div>{questions.map(([title, text]) =>
          <details key={title} name="questions">
            <summary>{title}<Plus size={24} strokeWidth={1.7} aria-hidden="true"/></summary>
            <p>{text}</p>
          </details>)}</div>
      </section>
    </main>
    <footer className="mp-footer">
      <div className="mp-frame flex flex-wrap items-center">
        <a href="#start" aria-label="MovePass 맨 위로"><Image src="/mvpass.svg" width={118} height={19} alt="MVPASS" unoptimized/></a>
        <small>© MovePass</small>
        <a href="#kiosk">키오스크</a>
        <a href="#console">관리자 기능</a>
        <a href="/admin">관리자 로그인</a>
      </div>
    </footer>
  </div>;
}
