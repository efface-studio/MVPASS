"use client";

import { guidePath } from "@/lib/publicSite";
import { ChevronRight } from "lucide-react";
import Image from "next/image";
import { kioskSystems } from "@/lib/install";
import { IPhoneScreen } from "./PhoneScene";
import { ramp, useScrollScene } from "./useScrollScene";

function reveal(stage: HTMLElement, p: number) {
  const unpack = ramp(p, -0.16, 0.61);
  stage.style.setProperty("--pan", ramp(p, .08, .72).toFixed(4));
  stage.style.setProperty("--phones", ramp(p, 0.22, 0.87).toFixed(4));
  stage.style.setProperty("--spread", unpack.toFixed(4));
  stage.style.setProperty("--raise", ramp(p, -0.62, 0.04).toFixed(4));
}

export function TabletScene() {
  const { scene } = useScrollScene(reveal);
  return <section className="mp-tablets" id="tablets" aria-labelledby="tablet-title" ref={scene}>
    <div className="mp-tablet-stage" data-pin>
      <div className="mp-frame">
        <h2 id="tablet-title">굳이 키오스크를 <br/>구매할 필요 없습니다.</h2>
        <p>아이폰과 갤럭시 폰부터<br/> 태블릿, Windows PC까지<br/> 가지고 있는 기기로 출석을 받으세요.</p>
        <div className="mp-devices" role="img" aria-label="MovePass의 언어 선택과 시작 화면이 표시된 아이패드, 출석을 마친 아이폰, 갤럭시 탭과 갤럭시 폰">
          <div className="mp-tab-back"><span /></div>
          <div className="mp-tablet">
            <Image src="/product/ipad-ready.webp?v=174" alt="" width={1536} height={2198} sizes="(max-width: 1100px) 36vw, 385px" />
          </div>
          <div className="mp-galaxy"><i/><i/><i/></div>
          <div className="mp-phone"><IPhoneScreen/></div>
        </div>
        <div className="mp-specs">
          <h3>권장 사양</h3>
          <dl>
            <div><dt>아이폰 · 아이패드</dt><dd>{kioskSystems.ios} · 기기 사전 등록</dd></div>
            <div><dt>갤럭시 폰 · 탭</dt><dd>{kioskSystems.android}</dd></div>
            <div><dt>Windows PC</dt><dd>{kioskSystems.windows}</dd></div>
          </dl>
          <a href={guidePath + "#check-in"}>기기별 설치 조건과 출석 방법<ChevronRight aria-hidden size={16}/></a>
        </div>
      </div>
    </div>
  </section>;
}
