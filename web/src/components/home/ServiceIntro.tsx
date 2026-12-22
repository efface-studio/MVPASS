"use client";

import { useState } from "react";
import { FileSpreadsheet, FileText } from "lucide-react";
import { Customization } from "./Customization";
import { ramp, useScrollScene } from "./useScrollScene";

const periods = ["10월", "11월", "12월"];
const metrics = [
  {name:"출석 건수", counts:[1032,1128,1248]},
  {name:"행사 참가자", counts:[126,145,168]},
  {name:"장소 대관", counts:[36,42,48]},
  {name:"물품 대여", counts:[58,74,82]},
];
const numbers=new Intl.NumberFormat("ko-KR");
const formats=[["PDF",FileText],["Excel",FileSpreadsheet]] as const;

function reveal(stage:HTMLElement,p:number) {
  stage.style.setProperty("--paper",ramp(p,-.36,.05).toFixed(4));
}

export function ServiceIntro() {
  const {scene}=useScrollScene(reveal);
  const [format,select]=useState<"Excel"|"PDF">("PDF");
  return <section ref={scene} className="mp-intro" id="overview" aria-labelledby="overview-title">
    <div className="mp-intro-stage" data-pin>
      <div className="mp-frame mp-intro-grid">
        <div className="mp-intro-copy">
          <h2 id="overview-title">출석부터 <br/>실적 보고까지.</h2>
          <p>출석 기록과 행사 참가자 정보, 대관·대여 내역을 기간별로 자동 집계해요.</p>
          <p>기관에서 쓰는 서식에 맞춰 제출용 Excel과 PDF 문서를 자동으로 만들어요.</p>
        </div>
        <div className="mp-report" data-format={format}>
          <div className="mp-report-controls" role="group" aria-label="실적 보고서 예시 형식">
            {formats.map(([label,Icon])=><button type="button" key={label} aria-pressed={label===format}
              aria-controls="performance-example" onClick={()=>select(label)}><Icon aria-hidden size={18}/>{label}</button>)}
          </div>
          <div className="mp-report-sheet" id="performance-example" role="group" aria-label={format+" 실적 보고서 예시"}>
            <div className="mp-report-head"><span>중구청소년센터</span><span>2026년 4분기</span></div>
            <strong>운영 실적 보고서</strong>
            <table aria-label="분기별 실적 예시">
              <thead><tr><th scope="col">구분</th>{periods.map(m=><th scope="col" key={m}>{m}</th>)}<th scope="col">합계</th></tr></thead>
              <tbody>{metrics.map(({name,counts})=><tr key={name}>
                <th scope="row">{name}</th>
                {counts.map((value,i)=><td key={periods[i]}>{numbers.format(value)}</td>)}
                <td>{numbers.format(counts.reduce((sum,value)=>sum+value,0))}</td>
              </tr>)}</tbody>
            </table>
            <div className="mp-report-foot"><span>단위　건 · 명</span><span>{format==="PDF"?"1 / 1":"분기별 실적"}</span></div>
          </div>
        </div>
        <Customization/>
      </div>
    </div>
  </section>;
}
