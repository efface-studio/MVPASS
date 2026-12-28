"use client";

import { words, type Language } from "@/lib/publicLocale";
import Image from "next/image";
import type { ReactNode } from "react";
import { ramp, sceneSteps, useScrollScene } from "./useScrollScene";

const timing = sceneSteps(.55);

function present(stage: HTMLElement, p: number) {
  stage.style.setProperty("--zoom", (1 + .21 * (ramp(p, .02, .55) - ramp(p, .67, 1))).toFixed(4));
  stage.style.setProperty("--touch", ramp(p, .18, .51).toFixed(4));
  stage.style.setProperty("--verified", ramp(p, .49, .6).toFixed(4));
  const state = timing.index(p) ? "result" : "start";
  if (stage.dataset.state !== state) stage.dataset.state = state;
}

export function KioskScene({ children,lang="ko" }: { children: ReactNode;lang?: Language }) {
  const t = words(lang);
  const { scene } = useScrollScene(present);
  return <section ref={scene} className="mp-scene" id="start" aria-label={t("MovePass 출석과 신청 키오스크", "MovePass check-in kiosk", "MovePass 签到终端", "MovePass チェックイン端末")}>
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
              <Image src="/product/ready.webp?v=174" className="mp-terminal-menu" width={1380} height={2116}
                alt="청소년센터에서 얼굴 인증, QR 출석, 회원 로그인과 대관·행사·대여·동아리 서비스를 선택하는 화면"
                loading="eager" unoptimized/>
              <i className="mp-face-touch" aria-hidden/>
              <Image src="/product/hero-checked.webp?v=174" className="mp-verified" fetchPriority="low" width={1380} height={2116}
                alt="인증 완료. 환영합니다, 홍길동님 (정기 회원). 12월 23일 13:10:41" loading="eager" unoptimized/>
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
