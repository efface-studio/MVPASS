"use client";

import Image from "next/image";
import { Check, DoorOpen, PackageOpen, QrCode, ScanFace, UsersRound } from "lucide-react";
import type { ReactNode } from "react";
import { TerminalBar } from "./TerminalBar";
import { ramp, sceneSteps, useScrollScene } from "./useScrollScene";

const timing = sceneSteps(.55);

function present(stage: HTMLElement, p: number) {
  stage.style.setProperty("--zoom", (1 + .21 * ramp(p, .02, .6)).toFixed(4));
  stage.style.setProperty("--touch", ramp(p, .18, .51).toFixed(4));
  stage.style.setProperty("--verified", ramp(p, .49, .6).toFixed(4));
  const state = timing.index(p) ? "result" : "start";
  if (stage.dataset.state !== state) stage.dataset.state = state;
}

function WelcomeScreen() {
  return <div className="mp-terminal">
    <TerminalBar/>
    <div className="mp-terminal-heading">출석 체크<small>오후 1:10</small></div>
    <div className="mp-terminal-checkin">
      <div><ScanFace/>얼굴인식<i className="mp-face-touch"/></div>
      <div><QrCode/>QR 출석</div>
    </div>
    <div className="mp-terminal-tasks">
      <span><DoorOpen/>장소 대관</span>
      <span><UsersRound/>행사 신청</span>
      <span><PackageOpen/>물품 대여</span>
    </div>
    <div className="mp-terminal-foot">사용자 등록 <span/> 출석 관리</div>
  </div>;
}

export function KioskScene({ children }: { children: ReactNode }) {
  const { scene } = useScrollScene(present, undefined, timing);
  return <section ref={scene} className="mp-scene" id="start" aria-label="MovePass 출석과 신청 키오스크">
    <div className="mp-stage" data-pin>
      <div className="mp-photo">
        <div className="mp-plane">
          <picture>
            <source media="(max-aspect-ratio: 4/5), (max-width: 720px) and (orientation: portrait)" srcSet="/product/reception-tall.webp" width={940} height={1672}/>
            <Image className="mp-lobby" src="/product/reception.webp" alt="" width={1672} height={941}
              unoptimized loading="eager" fetchPriority="high" />
          </picture>
          <div className="mp-hardware">
            <div className="mp-screen" role="img" aria-label="얼굴인식과 QR 출석을 지원하는 키오스크에서 얼굴인식을 누르면 인증 완료와 홍길동님의 소속, 출석 시각이 나타납니다.">
              <WelcomeScreen/>
              <div className="mp-terminal mp-verified">
                <TerminalBar status="인증 완료"/>
                <div>
                  <Check strokeWidth={2.5}/>
                  <strong>인증 완료</strong>
                  <b>환영합니다, 홍길동님 (정기 회원)</b>
                  <time dateTime="13:10:41">12월 22일 오후 1:10:41</time>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="mp-frame mp-copy">
        <div className="mp-opening">
          <h1>{children}</h1>
        </div>
      </div>
    </div>
    <div id="check-in" className="mp-anchor" aria-hidden="true"/>
  </section>;
}
