"use client";

import { words, type Language } from "@/lib/publicLocale";
import { ramp, useScrollScene } from "./useScrollScene";
import { ReportPreview } from "./ReportPreview";
import { Customization } from "./Customization";
export function ServiceIntro({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const {scene} = useScrollScene((stage, p) => {
    stage.style.setProperty("--collect", ramp(p,0,.68).toFixed(4));
    stage.style.setProperty("--sheet", ramp(p,.18,1).toFixed(4));
  }, "report");
  return <section ref={scene} className="mp-intro" id="overview" aria-labelledby="overview-title">
    <div className="mp-intro-stage" data-pin>
      <div className="mp-frame mp-intro-grid">
        <div className="mp-intro-copy">
          <h2 id="overview-title">{t("출석부터 실적 보고까지.", "From check-in to reporting.", "从签到到业绩报告。", "出席管理から実績報告まで。")}</h2>
          <p>{t("무브패스는 출석 기록과 행사 참가자 정보, 대관·대여 내역을 자동 집계해요.", "MovePass brings attendance, event responses, bookings and loans together.", "MovePass 自动汇总签到、活动参加者、场地和物品借用记录。", "出席、イベント参加者、施設予約、備品貸出の記録を自動集計します。")}</p>
          <p>{t("기관에서 쓰는 서식에 맞춰 제출용 Excel과 PDF 문서를 자동으로 만들어요.", "Generate Excel and PDF reports in your organization’s own format.", "按机构指定的格式自动生成可提交的 Excel 和 PDF 文件。", "指定の書式で提出用の Excel と PDF を自動作成します。")}</p>
        </div>
        <ReportPreview lang={lang}/>
        <Customization lang={lang}/>
      </div>
    </div>
  </section>;
}
