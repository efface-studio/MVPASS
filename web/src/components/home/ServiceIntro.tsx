"use client";

import { words, type Language } from "@/lib/publicLocale";
import { ramp, useScrollScene } from "./useScrollScene";
import Image from "next/image";
import { useRef, useState } from "react";
import { QuarterGraph, ReportPreview } from "./ReportPreview";
import { Customization } from "./Customization";

// Keep per-frame changes on the moving elements. The cursor is removed
// when the visitor selects a month or a worksheet manually.
function moveLayers(stage: HTMLElement, progress: number) {
  const ledger = stage.querySelector<HTMLElement>(".mp-ledger");
  if (ledger) ledger.style.transform = "translateY(" + (-14 - progress * 34) + "%)";
  stage.querySelector<HTMLElement>(".mp-demo-pointer")?.style.setProperty("--lift", String(progress));
}

export function ServiceIntro({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const barsComplete = useRef(false);
  const [month, setMonth] = useState(-1);
  const [sheet, setSheet] = useState(2);
  const {scene} = useScrollScene<HTMLDivElement>((stage, progress) => {
    moveLayers(stage,progress);
    const next = progress < .26 || progress >= .9 ? -1 : progress < .46 ? 0 : progress < .66 ? 1 : 2;
    if (month !== next) setMonth(next);
    // The last of 12 staggered bars finishes before the first month is selected.
    if (barsComplete.current && progress >= .26) return;
    barsComplete.current = progress >= .26;
    stage.querySelectorAll<HTMLElement>(".mp-months i").forEach((bar, index) => {
      const start = index * .005;
      bar.style.transform = `scaleY(${.12 + .88 * ramp(progress, start, start + .17)})`;
    });
  });
  const {scene: workbook} = useScrollScene<HTMLDivElement>((stage, progress) => {
    moveLayers(stage,progress);
    const report=stage.querySelector<HTMLElement>(".mp-report");
    if (report) report.style.transform="translateY("+((1-progress)*18)+"px)";
    const next = progress < .26 || progress >= .73 ? 2 : progress < .5 ? 0 : 1;
    if (sheet !== next) setSheet(next);
    stage.style.setProperty("--fill", String(ramp(progress, 0, .18)));
  });
  return <section className="mp-intro" id="overview" aria-labelledby="overview-title">
    <div ref={scene} className="mp-chart-track">
      <div className="mp-intro-stage" data-pin>
        <div className="mp-ledger" aria-hidden="true">
          <Image src="/product/efface-1.webp" alt="" width={1995} height={1300} unoptimized/>
        </div>
        <div className="mp-frame mp-story-row">
          <QuarterGraph lang={lang} demo={month}/>
          <div className="mp-story-words">
            <span>MovePass Reports</span>
            <h2 id="overview-title">{lang==="ko" ? <>출석부터 <br/>실적 보고까지.</> : t("", "From check-in to reporting.","从签到到业绩报告。","出席管理から実績報告まで。")}</h2>
            <p>{t("출석 기록과 행사 참가자 정보, 장소 대관과 물품 대여 내역을 자동으로 집계해요.","Attendance, participants, bookings and loans are counted automatically.","自动汇总签到、活动参加者、场地和物品借用记录。","出席、イベント参加者、施設予約、備品貸出の記録を自動集計します。")}</p>
          </div>
        </div>
      </div>
    </div>
    <div ref={workbook} className="mp-book-track" id="report-sample">
      <div className="mp-intro-stage" data-pin>
        <div className="mp-ledger" aria-hidden="true">
          <Image src="/product/report-ledger.webp" alt="" width={1664} height={883} unoptimized/>
        </div>
        <div className="mp-frame mp-story-row mp-examples">
          <div className="mp-story-words">
            <span>Excel &amp; PDF</span>
            <h3>{lang==="ko" ? <>기관 양식에 맞춰<br/>보고서까지 자동으로.</> : t("", "Reports in your own format.", "符合机构格式的业绩报告。", "施設の書式に合わせた実績報告書。")}</h3>
            <p>{t("월별 실적과 참가자 명단을 모아 제출용 문서를 만들어요.", "Turn monthly totals and participant lists into reports ready for submission.", "汇总每月业绩和参加者名单，自动生成可提交的报告。", "月別実績と参加者名簿をまとめて、提出用の書類を作成します。")}</p>
          </div>
          <ReportPreview lang={lang} demo={sheet}/>
        </div>
      </div>
    </div>
    <div className="mp-frame mp-intro-grid">
      <Customization lang={lang}/>
    </div>
  </section>;
}
