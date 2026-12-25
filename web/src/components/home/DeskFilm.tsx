"use client";

import { useRef } from "react";
import { words, type Language } from "@/lib/publicLocale";
import { useScrollFilm } from "./useScrollFilm";

export function DeskFilm({lang}: {lang:Language}) {
  const t=words(lang);
  const host=useRef<HTMLElement>(null);
  useScrollFilm(host, "desk");
  return <section id="desk" ref={host} className="mp-desk" aria-labelledby="desk-title">
    <div>
      <h2 id="desk-title">{t("키오스크에서 관리자 화면까지","From kiosk to dashboard","从终端到管理页面","端末から管理画面へ")}</h2>
      <div className="mp-film">
        <video muted playsInline preload="none" aria-hidden="true"/>
        <div className="mp-frame">
          <div><span>{t("현장 키오스크","Kiosk","自助终端","キオスク")}</span>
            <h3>{t("로비에서 출석하면","Check in at the door","在大厅签到","ロビーで受付")}</h3>
            <p>{t("얼굴인식, QR, 회원 로그인 중 편한 방법을 고르세요.","Use your face, a QR code or your member ID.","可选择人脸识别、二维码或会员账号。","顔認証、QR、会員ログインから選べます。")}</p></div>
          <div className="mp-sync-caption">
            <span>{t("예시 기록","Sample record","示例记录","記録例")}</span>
            <h3>{t("홍길동 · 13:10:41","Hong · 13:10:41","洪吉童 · 13:10:41","洪吉童 · 13:10:41")}</h3>
            <p>{t("1층 로비에서 확인한 출석이 관리자 화면에 반영돼요.","The lobby check-in appears in the attendance log.","大厅签到同步至管理页面。","ロビーでの受付が管理画面に反映されます。")}</p>
          </div>
          <div><span>{t("이페이스 · 관리자 화면 예시","efface · Admin example","efface · 管理示例","efface · 管理画面例")}</span>
            <h3>{t("기록은 한곳에","One shared record","统一管理记录","記録をひとつに")}</h3>
            <p>{t("오늘 출석이 86건으로 늘었어요. 전체 보기를 누르면 홍길동님의 출석 시각을 확인할 수 있어요.","Today’s total reaches 86. Select View all to see when Hong checked in.","今日签到增至86次。点击查看全部，即可确认洪吉童的签到时间。","今日の出席が86件に。すべて表示を押すと洪吉童さんの出席時刻を確認できます。")}</p></div>
        </div>
      </div>
    </div>
  </section>;
}
