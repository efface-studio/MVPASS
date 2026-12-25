"use client";

import { useRef } from "react";
import { ChevronRight } from "lucide-react";
import { prefix, words, type Language } from "@/lib/publicLocale";
import { guidePath } from "@/lib/publicSite";
import { kioskSystems } from "@/lib/install";
import { useScrollFilm } from "./useScrollFilm";

export function TabletScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const scene = useRef<HTMLDivElement>(null);
  useScrollFilm(scene, "hardware");
  return <section className="mp-tablets" id="tablets" aria-labelledby="tablet-title">
    <div ref={scene} data-track>
      <div className="mp-tablet-stage" data-take>
        <div className="mp-device-copy">
          <h2 id="tablet-title">{lang==="ko" ? <>키오스크를 따로 <br/>살 필요 없어요.</> : t("", "Use devices you already own.", "无需另购自助终端。", "専用端末の購入は不要です。")}</h2>
          <p>{t("지금 쓰는 기기에 무브패스를 설치하면 바로 출석을 받을 수 있어요.", "Install MovePass to check people in on a device you already use.", "在现有设备上安装 MovePass 即可签到。", "お使いの端末に MovePass をインストールして出席を記録できます。")}</p>
        </div>
        <div className="mp-device-art">
          <video className="mp-hardware-film" muted playsInline preload="none" aria-hidden="true" poster="/product/hardware.webp"/>
        </div>
        <div className="mp-specs">
          <h3>{t("권장 사양","Requirements","设备要求","推奨環境")}</h3>
          <ul>
            <li>{lang==="ko" ? kioskSystems.ios : "iOS / iPadOS 16+"} · {t("기기 사전 등록","pre-registration","需预先注册","事前登録")}</li>
            <li>{lang==="ko" ? kioskSystems.android : "Android 10+ · 64-bit"}</li>
            <li>{lang==="ko" ? kioskSystems.windows : "Windows 10 (2004)+ · x64"}</li>
          </ul>
          <a href={prefix(lang)+guidePath + "#check-in"} aria-label={t("기기별 설치 조건과 출석 방법", "Setup and check-in", "安装与签到", "導入とチェックイン")}>
            {t("설치 안내","Setup","安装指南","導入ガイド")}<ChevronRight aria-hidden size={14}/>
          </a>
        </div>
      </div>
    </div>
  </section>;
}
