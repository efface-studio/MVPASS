"use client";

import { useRef } from "react";
import { ChevronRight } from "lucide-react";
import { prefix, words, type Language } from "@/lib/publicLocale";
import { guidePath } from "@/lib/publicSite";
import { kioskSystems } from "@/lib/install";
import { useScrollFilm } from "./useScrollFilm";

export function TabletScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const captions = [
    {
      device: "tablet",
      title: t("쓰던 태블릿을\n출석 키오스크로.", "Turn your tablet into a kiosk.", "让平板电脑变成签到机。", "お使いのタブレットを受付端末に。"),
      body: t("태블릿에 무브패스를 설치하고\n안내 데스크에 세워 두세요.", "Install MovePass on your tablet and set it on the front desk.", "在平板电脑上安装 MovePass，放在服务台即可。", "タブレットに MovePass をインストールして、受付に置くだけです。"),
    },
    {
      device: "phone",
      title: t("행사장에선\n스마트폰 한 대로.", "Check guests in with a phone.", "活动签到，一部手机就够了。", "イベントではスマホで受付。"),
      body: t("입구에서 참가자의 QR 코드를 스캔하면\n출석이 바로 기록돼요.", "Scan each guest’s QR code at the door to record attendance.", "在入口用手机扫描参加者的二维码，即可记录出席情况。", "入口で参加者の QR コードを読み取ると、出席が記録されます。"),
    },
    {
      device: "kiosk",
      title: t("로비에선\n기존 키오스크로.", "Use your lobby kiosk.", "用大厅里已有的自助终端。", "ロビーの端末はそのまま活用。"),
      body: t("Windows 키오스크에서 방문자가 직접\n출석하고 현장 접수도 할 수 있어요.", "Visitors can check in and register on your Windows kiosk.", "访客可以在 Windows 自助终端上自行签到和现场报名。", "Windows 端末で来場者自身が出席登録や当日申込みを行えます。"),
    },
    {
      device: "still",
      title: t("쓰던 기기를\n출석 키오스크로.", "Use the devices you have.", "用现有设备签到。", "お手持ちの端末で受付。"),
      body: t("태블릿과 스마트폰, Windows PC에서\n무브패스로 출석을 받을 수 있어요.", "Run MovePass on a tablet, phone or Windows PC.", "在平板电脑、手机或 Windows 电脑上使用 MovePass 签到。", "タブレットやスマホ、Windows PC で MovePass を使えます。"),
    },
  ];
  const scene = useRef<HTMLDivElement>(null);
  useScrollFilm(scene, "hardware");
  return <section className="mp-tablets" id="tablets" aria-labelledby="tablet-title">
    <div ref={scene} data-track>
      <div className="mp-tablet-stage" data-take>
        <div className="mp-device-copy">
          <h2 id="tablet-title">
            {captions.map(({device,title}) => <span key={device} data-for={device}>{title}</span>)}
          </h2>
          <p>{captions.map(({device,body}) => <span key={device} data-for={device}>{body}</span>)}</p>
        </div>
        <div className="mp-device-art">
          <video className="mp-hardware-film" muted playsInline preload="none" aria-hidden="true"/>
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
