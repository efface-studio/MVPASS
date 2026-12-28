"use client";

import { words, type Language } from "@/lib/publicLocale";
import { useRef } from "react";
import { useScrollFilm } from "./useScrollFilm";
import Image from "next/image";
import { ArrowDown } from "lucide-react";
import { QuarterGraph, ReportPreview } from "./ReportPreview";
import { Customization } from "./Customization";
export function ServiceIntro({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const scene = useRef<HTMLDivElement>(null);
  useScrollFilm(scene, "paperwork");
  return <section className="mp-intro" id="overview" aria-labelledby="overview-title">
    <div ref={scene} data-track>
      <div className="mp-intro-stage" data-take>
        <div className="mp-ledger" aria-hidden="true">
          <Image src="/product/efface-1.webp" alt="" width={1995} height={1300} unoptimized/>
        </div>
        <div className="mp-frame mp-report-story">
          <div className="mp-story-row mp-story-counts">
            <QuarterGraph lang={lang}/>
            <div className="mp-story-words">
              <span>MovePass Reports</span>
              <h2 id="overview-title">{lang==="ko" ? <>출석부터 <br/>실적 보고까지.</> : t("", "From check-in to reporting.","从签到到业绩报告。","出席管理から実績報告まで。")}</h2>
              <p>{t("출석 기록과 행사 참가자 정보, 장소 대관과 물품 대여 내역을 자동으로 집계해요.","Attendance, participants, bookings and loans are counted automatically.","自动汇总签到、活动参加者、场地和物品借用记录。","出席、イベント参加者、施設予約、備品貸出の記録を自動集計します。")}</p>
            </div>
          </div>
          <div className="mp-story-row mp-story-print">
            <video className="mp-paper-film" muted playsInline preload="auto" aria-hidden="true"/>
            <div className="mp-story-words">
              <span>Excel &amp; PDF</span>
              <h3>{lang==="ko" ? <>기관 양식에 맞춰<br/>제출용 문서까지<br/>자동으로 만들어요.</> : t("", "Ready to submit, in your organization’s format.", "按机构指定的格式自动生成可提交的文件。", "指定の書式で提出用の書類を自動作成します。")}</h3>
              <a href="#report-sample">{t("보고서 예시 보기","View examples","查看报告示例","レポート例を見る")}<ArrowDown size={18} aria-hidden/></a>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div className="mp-frame mp-intro-grid mp-examples" id="report-sample">
      <h3>{t("실적 보고서 예시","Sample reports","报告示例","レポート例")}</h3>
      <ReportPreview lang={lang}/>
      <Customization lang={lang}/>
    </div>
  </section>;
}
