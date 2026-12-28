"use client";

import { useLayoutEffect, useRef } from "react";
import { words, type Language } from "@/lib/publicLocale";
import { useScrollFilm } from "./useScrollFilm";

export function DeskFilm({ lang }: { lang: Language }) {
  const t = words(lang);
  const host = useRef<HTMLElement>(null);
  // The public HTML is shared across platforms. An iPad requesting a desktop
  // page can also say Macintosh, but reports multiple simultaneous touches.
  useLayoutEffect(() => {
    const section = host.current;
    if (!section || !/Macintosh/.test(navigator.userAgent) || navigator.maxTouchPoints >= 2) return;
    // The browser may already have followed a fragment below the film. Preserve
    // its on-screen position when hydration adds the extra scroll distance.
    const following = scrollY > 0 ? section.nextElementSibling : null;
    const before = following?.getBoundingClientRect().top;
    section.setAttribute("data-mac", "");
    if (following && before !== undefined && before <= innerHeight) {
      const shift = following.getBoundingClientRect().top - before;
      if (shift) window.scrollBy({top:shift, behavior:"instant"});
    }
  }, []);
  useScrollFilm(host, "desk");
  return <section id="desk" ref={host} className="mp-desk" aria-labelledby="desk-title">
    <div>
      <h2 id="desk-title">{t("키오스크에서 관리자 화면까지","From kiosk to dashboard","从终端到管理页面","端末から管理画面へ")}</h2>
      <div className="mp-film">
        <video muted playsInline preload="none" aria-hidden="true"/>
        <div className="mp-frame">
          <div data-cue="checkin">
            <span>{t("이페이스 · 키오스크 예시","efface · Kiosk demo","efface · 终端示例","efface · 端末の例")}</span>
            <h3>{t("로비에서 출석하면","Check in at the door","在大厅签到","ロビーで出席登録")}</h3>
            <p>{t("등록한 얼굴을 확인하고 이름과 출석 시각을 표시해요.","The kiosk recognizes your face and shows your name and check-in time.","终端识别人脸后，显示姓名和签到时间。","端末が顔を認証し、名前と出席時刻を表示します。")}</p>
          </div>
          <div data-cue="transfer">
            <h3>{t("홍길동 · 13:10:41","Hong · 13:10:41","洪吉童 · 13:10:41","洪吉童 · 13:10:41")}</h3>
            <p>{t("본점 로비의 출석 기록이 관리자 화면에 바로 반영돼요.","The lobby check-in reaches the admin dashboard.","大厅的签到记录同步到管理页面。","1階ロビーの出席記録が管理画面に届きます。")}</p>
          </div>
          <div data-cue="total">
            <span>{t("이페이스 · 운영 현황 예시","efface · Dashboard demo","efface · 管理示例","efface · 管理画面の例")}</span>
            <h3>{t("출석 85건에서 86건으로","One more check-in","今日签到增加一人","今日の出席が1件増加")}</h3>
            <p>{t("홍길동님의 출석 기록이 목록 상단에 추가돼요.","Today’s count goes from 85 to 86. Hong appears at the top of the list.","今日签到从85次增至86次，洪吉童出现在首行。","今日の出席が85件から86件に変わり、洪吉童さんが先頭に表示されます。")}</p>
          </div>
          <div data-cue="search">
            <h3>{t("이름으로 기록을 찾고","Search by name","按姓名查询","名前で記録を検索")}</h3>
            <p>{t("홍길동님의 출석 시각과 지점을 확인해요.","See when and where Hong checked in.","查看洪吉童的签到时间和地点。","洪吉童さんの出席時刻と拠点を確認できます。")}</p>
          </div>
          <div data-cue="export">
            <h3>{t("필요한 내역만 엑셀로","Save the results in Excel","导出 Excel 表格","必要な記録をExcelに")}</h3>
            <p>{t("조회한 기록을 엑셀 파일로 내려받아요.","Download just the records that match your search.","只需下载符合查询条件的签到记录。","検索条件に合う出席記録だけをダウンロードできます。")}</p>
          </div>
        </div>
      </div>
    </div>
  </section>;
}
