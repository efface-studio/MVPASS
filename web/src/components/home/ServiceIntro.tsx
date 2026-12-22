"use client";

import { ReportPreview } from "./ReportPreview";
import { Customization } from "./Customization";
import { ramp, useScrollScene } from "./useScrollScene";

function reveal(stage:HTMLElement,p:number) {
  stage.style.setProperty("--pan",ramp(p,.05,.9).toFixed(4));
}

export function ServiceIntro() {
  const {scene}=useScrollScene(reveal);
  return <section ref={scene} className="mp-intro" id="overview" aria-labelledby="overview-title">
    <div className="mp-intro-stage" data-pin>
      <div className="mp-frame mp-intro-grid">
        <div className="mp-intro-copy">
          <h2 id="overview-title">출석부터 실적 보고까지.</h2>
          <p>무브패스는 출석 기록과 행사 참가자 정보, 대관·대여 내역을 자동 집계해요.</p>
          <p>기관에서 쓰는 서식에 맞춰 제출용 Excel과 PDF 문서를 자동으로 만들어요.</p>
        </div>
        <ReportPreview/>
        <Customization/>
      </div>
    </div>
  </section>;
}
