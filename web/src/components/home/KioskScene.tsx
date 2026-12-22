"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { ramp, useScrollScene } from "./useScrollScene";

function presentKiosk(stage: HTMLElement, p: number) {
  const exit = ramp(p, 0.04, 0.31);
  const enter = ramp(p, 0.32, 0.62);
  const zoom = ramp(p, 0, 0.64);
  stage.style.setProperty("--zoom", (1 + 0.51 * zoom - 0.10 * ramp(p, 0.75, 1)).toFixed(4));
  stage.style.setProperty("--ready", (1 - exit).toFixed(4));
  stage.style.setProperty("--lift", (-96 * exit).toFixed(1) + "px");
  stage.style.setProperty("--arrive", enter.toFixed(4));
  stage.style.setProperty("--rise", (88 * (1 - enter)).toFixed(1) + "px");
  stage.style.setProperty("--press", ramp(p, 0.33, 0.59).toFixed(4));
  stage.style.setProperty("--done", p >= 0.675 ? "1" : "0");
  stage.dataset.state = p >= 0.32 ? "result" : "start";
}

export function KioskScene({ children }: { children: ReactNode }) {
  const { scene } = useScrollScene(presentKiosk);

  return <section ref={scene} className="mp-scene" id="start" aria-label="MovePass 얼굴인식 키오스크">
    <div className="mp-stage" data-pin>
      <div className="mp-photo">
        <div className="mp-plane">
          <picture>
            <source media="(max-aspect-ratio: 4/5), (max-width: 720px) and (orientation: portrait)" srcSet="/product/reception-tall.webp" width={940} height={1672}/>
            <Image className="mp-lobby" src="/product/reception.webp" alt="" width={1672} height={941}
              unoptimized loading="eager" fetchPriority="high" />
          </picture>
          <div className="mp-screen" role="img" aria-label="키오스크에서 출석하기를 누르면 얼굴 확인 후 이름과 소속, 출석 시간이 표시됩니다.">
            <Image src="/product/ready.webp" width={864} height={1336} alt="" loading="eager" unoptimized/>
            <span className="mp-touch"/>
            <Image className="mp-done" src="/product/checked-in.webp" width={864} height={1336} alt="" loading="eager" unoptimized/>
          </div>
        </div>
      </div>
      <div className="mp-frame mp-copy">
        <div className="mp-opening">
          <h1>{children}</h1>
        </div>
        <div className="mp-result">
          <h2>출석하기를 누르고<br/>카메라를 보세요.</h2>
          <p>등록한 얼굴을 확인하면<br/>이름과 소속, 출석 시간이 잠시 표시돼요.</p>
        </div>
      </div>
    </div>
    <div id="check-in" className="mp-anchor" aria-hidden="true"/>
  </section>;
}
