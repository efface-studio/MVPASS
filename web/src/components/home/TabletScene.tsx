"use client";

import Image from "next/image";
import { IPhoneScreen } from "./PhoneScene";
import { ramp, useScrollScene } from "./useScrollScene";

function reveal(stage: HTMLElement, p: number) {
  const unpack = ramp(p, -0.16, 0.61);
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
        <p>아이패드와 갤럭시 탭은 물론,<br/> 쓰지 않는 아이폰과 갤럭시 폰도<br/> 출석용 키오스크로 활용하세요.</p>
        <div className="mp-devices" role="img" aria-label="MovePass 출석 화면이 표시된 아이패드와 아이폰, 갤럭시 탭과 갤럭시 폰">
          <div className="mp-tab-back"><span /></div>
          <div className="mp-tablet">
            <Image src="/product/ipad-ready.webp" alt="" width={1004} height={1437} sizes="(max-width: 1100px) 36vw, 385px" />
          </div>
          <div className="mp-galaxy"><i/><i/><i/></div>
          <div className="mp-phone"><IPhoneScreen/></div>
        </div>
        <div className="mp-specs">
          <h3>권장 사양</h3>
          <dl>
            <div><dt>아이폰 · 아이패드</dt><dd>iOS · iPadOS 16 이상 · TrueDepth 전면 카메라</dd></div>
            <div><dt>갤럭시 폰 · 탭</dt><dd>Android 10 이상 · 64비트 · 전면 카메라 · 하드웨어 기반 키 저장소</dd></div>
          </dl>
          <small>기종에 따라 지원 기능이 다릅니다. 도입 전 얼굴 등록과 인식 호환성을 확인해 주세요.</small>
        </div>
      </div>
    </div>
  </section>;
}
