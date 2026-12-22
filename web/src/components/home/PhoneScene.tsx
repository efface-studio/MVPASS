"use client";

import Image from "next/image";
import { ramp, useScrollScene } from "./useScrollScene";

export function StatusBar() {
  return <div className="mp-phone-status" aria-hidden="true">
    <span>1:10</span>
    <span className="mp-island" />
    <svg viewBox="0 0 76 14" fill="currentColor">
      <rect x="1" y="8" width="3.8" height="5" rx="1"/>
      <rect x="6" y="6" width="3.8" height="7" rx="1"/>
      <rect x="11" y="3" width="3.8" height="10" rx="1"/>
      <rect x="16" y="1" width="3.8" height="12" rx="1"/>
      <path d="M25 4.6a13 13 0 0 1 18 0l-2 2a10 10 0 0 0-14 0zm3.4 3.2a8 8 0 0 1 11.2 0l-2 2a5 5 0 0 0-7.2 0zm3.3 3.1a3.4 3.4 0 0 1 4.6 0L34 13.3z"/>
      <rect x="48" y="1" width="24" height="12" rx="3.8" fill="none" stroke="currentColor" opacity=".46"/>
      <path d="M73.8 5a2.2 2.2 0 0 1 0 4z" opacity=".5"/>
      <rect x="49.6" y="2.6" width="20.8" height="8.8" rx="2.4"/>
    </svg>
  </div>;
}

export function IPhoneScreen({ completed = false }: { completed?: boolean }) {
  return <div className="mp-phone-glass">
    <StatusBar/>
    <div className="mp-ios">
      {!completed && <>
        <Image src="/product/ios-ready.webp" alt="" width={1206} height={2334} unoptimized />
        <span className="mp-touch" />
      </>}
      <Image src="/product/ios-checked.webp" alt="" width={1206} height={2334} unoptimized />
    </div>
  </div>;
}

function presentPhone(stage: HTMLElement, p: number) {
  const enter = ramp(p, -0.59, 0);
  const press = ramp(p, 0.1, 0.39);
  const complete = ramp(p, 0.41, 0.61);
  const inspect = ramp(p, 0.08, 0.48) - ramp(p, 0.63, 0.98);
  stage.style.setProperty("--enter", enter.toFixed(4));
  stage.style.setProperty("--press", press.toFixed(4));
  stage.style.setProperty("--complete", complete >= 0.5 ? "1" : "0");
  stage.style.setProperty("--inspect", inspect.toFixed(4));
  stage.dataset.state = complete >= 0.5 ? "checked" : "ready";
}

export function PhoneScene() {
  const { scene } = useScrollScene(presentPhone);
  return <section ref={scene} className="mp-privacy" id="privacy" aria-labelledby="privacy-title">
    <div className="mp-phone-stage" data-pin>
      <div className="mp-frame grid items-center">
        <div className="mp-privacy-copy">
          <h2 id="privacy-title">얼굴 인식은 기기에서,<br/>출석 관리는 한곳에서.</h2>
          <div className="mp-privacy-notes">
            <p>얼굴의 특징을 추출하고 비교하는 일은 기기에서 처리해요.<br className="mp-break"/> 얼굴 사진과 영상은 서버로 보내지 않아요.</p>
            <p>서버는 얼굴 특징값을 암호화해 보관하고,<br className="mp-break"/> 사용자 정보와 출석·예약 내역을 한곳에서 관리해요.</p>
          </div>
        </div>
        <div className="mp-phone" role="img" aria-label="흰색 iPhone에서 실행한 MovePass iOS 앱의 출석 대기 화면과 이름, 소속, 출석 시간이 표시된 완료 화면 예시">
          <IPhoneScreen/>
        </div>
      </div>
    </div>
  </section>;
}
