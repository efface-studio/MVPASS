"use client";

import { prefix, words, type Language } from "@/lib/publicLocale";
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

export function TabletScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const { scene } = useScrollScene(reveal, 1050);
  return <section className="mp-tablets" id="tablets" aria-labelledby="tablet-title" ref={scene}>
    <div className="mp-tablet-stage" data-pin>
      <div className="mp-frame">
        <h2 id="tablet-title">{lang==="ko" ? <>굳이 키오스크를 <br/>구매할 필요 없습니다.</> : t("", "Use devices you already own.", "无需另购自助终端。", "専用端末の購入は不要です。")}</h2>
        <p>{lang==="ko" ? <>아이폰과 갤럭시 폰부터<br/> 태블릿, Windows PC까지<br/> 가지고 있는 기기로 출석을 받으세요.</> : t("", "Turn a phone, tablet or Windows PC into a check-in kiosk.", "用现有手机、平板电脑或 Windows 电脑即可签到。", "スマホ、タブレット、Windows PC で出席を記録できます。")}</p>
        <div className="mp-devices" role="img" aria-label="MovePass의 언어 선택과 시작 화면이 표시된 아이패드, 출석을 마친 아이폰, 갤럭시 탭과 갤럭시 폰">
          <div className="mp-tab-back"><span /></div>
          <div className="mp-tablet">
            <Image src="/product/ipad-ready.webp?v=174" alt="" width={1536} height={2198} sizes="(max-width: 1100px) 36vw, 385px" />
          </div>
          <div className="mp-galaxy"><i/><i/><i/></div>
          <div className="mp-phone"><IPhoneScreen/></div>
        </div>
        <div className="mp-specs">
          <h3>{t("권장 사양", "Device requirements", "设备要求", "推奨環境")}</h3>
          <dl>
            <div><dt>{t("아이폰 · 아이패드", "iPhone · iPad", "iPhone · iPad", "iPhone · iPad")}</dt><dd>{lang==="ko" ? kioskSystems.ios : "iOS / iPadOS 16+"} · {t("기기 사전 등록", "pre-registration required", "需预先注册", "事前登録")}</dd></div>
            <div><dt>{t("갤럭시 폰 · 탭", "Galaxy · Tab", "Galaxy · Tab", "Galaxy · Tab")}</dt><dd>{lang==="ko" ? kioskSystems.android : "Android 10+ · 64-bit"}</dd></div>
            <div><dt>Windows PC</dt><dd>{lang==="ko" ? kioskSystems.windows : "Windows 10 (2004)+ · x64"}</dd></div>
          </dl>
          <a href={prefix(lang)+guidePath + "#check-in"}>{t("기기별 설치 조건과 출석 방법", "Setup and check-in", "安装与签到", "導入とチェックイン")}<ChevronRight aria-hidden size={16}/></a>
        </div>
      </div>
    </div>
  </section>;
}
