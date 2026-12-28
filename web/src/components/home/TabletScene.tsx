"use client";

import { useRef } from "react";
import { ChevronRight } from "lucide-react";
import { prefix, words, type Language } from "@/lib/publicLocale";
import { guidePath } from "@/lib/publicSite";
import { kioskSystems } from "@/lib/install";
import type { Device } from "./deviceChapters";
import { useScrollFilm } from "./useScrollFilm";

export function TabletScene({ lang = "ko" }: { lang?: Language }) {
  const t = words(lang);
  const captions: { device: Device; label: string; title: string; body: string }[] = [
    {
      device: "tablet",
      label: t("태블릿", "Tablet", "平板电脑", "タブレット"),
      title: t(
        "쓰던 태블릿에\n앱만 설치하세요.",
        "Turn your tablet\ninto a kiosk.",
        "平板装上应用，\n就能签到。",
        "お手持ちのタブレットが\n受付端末に。",
      ),
      body: t(
        "안내 데스크에 세워 두면 방문자가 직접\n얼굴이나 QR로 출석할 수 있어요.",
        "Set it on the front desk so visitors can check in with their face or a QR code.",
        "将平板放在服务台，访客即可通过人脸识别或二维码自助签到。",
        "受付に置けば、顔認証やQRコードで来場者が自分でチェックインできます。",
      ),
    },
    {
      device: "phone",
      label: t("스마트폰", "Phone", "手机", "スマートフォン"),
      title: t(
        "행사장에선\n스마트폰 한 대로.",
        "Check guests in\nwith a phone.",
        "活动签到，\n一部手机就够了。",
        "イベントの受付は\nスマホ一台で。",
      ),
      body: t(
        "입구에서 참가자의 QR을 스캔하면\n명단에 출석 시간이 바로 기록돼요.",
        "Scan each guest’s QR code at the door to record their arrival time on the attendance list.",
        "在入口扫描参加者的二维码，签到时间会自动记录在名单上。",
        "入口で参加者のQRコードを読み取ると、名簿に受付時刻が記録されます。",
      ),
    },
    {
      device: "kiosk",
      label: t("키오스크", "Kiosk", "自助终端", "キオスク"),
      title: t(
        "로비에서 바로\n행사 신청까지.",
        "Self-service sign-up\nin the lobby.",
        "在大厅自助\n报名参加活动。",
        "ロビーでそのまま\nイベントに申込み。",
      ),
      body: t(
        "기존 Windows 키오스크에서 방문자가\n원하는 행사를 고르고 직접 신청해요.",
        "Visitors can browse events and register on the Windows kiosk you already have.",
        "使用已有的 Windows 自助终端，访客就能选择感兴趣的活动并报名。",
        "今あるWindows端末で、来場者がイベントを選び、その場で申し込めます。",
      ),
    },
  ];
  const scene = useRef<HTMLDivElement>(null);
  useScrollFilm(scene, "hardware");
  return (
    <section className="mp-tablets" id="tablets" aria-labelledby="tablet-title">
      <div ref={scene} data-track>
        <div className="mp-tablet-stage" data-take data-device="tablet">
          <div className="mp-device-copy">
            <div
              className="mp-device-choices"
              role="group"
              aria-label={t("기기 선택", "Choose a device", "选择设备", "機器を選択")}
            >
              {captions.map(({ device, label }) => (
                <button
                  key={device}
                  type="button"
                  data-jump={device}
                  aria-pressed={device === "tablet"}
                  aria-controls="tablet-title device-description"
                >
                  {label}
                </button>
              ))}
            </div>
            <h2 id="tablet-title">
              {captions.map(({ device, title }) => (
                <span key={device} data-for={device}>
                  {title}
                </span>
              ))}
            </h2>
            <p id="device-description">
              {captions.map(({ device, body }) => (
                <span key={device} data-for={device}>
                  {body}
                </span>
              ))}
            </p>
          </div>
          <div className="mp-device-art">
            <div className="mp-hardware-film" aria-hidden="true">
              <video muted playsInline preload="none" />
              <canvas width="0" height="0" hidden />
            </div>
            <noscript>
              <picture>
                <source media="(orientation:portrait)" srcSet="/product/hardware-open.webp?v=321.2" />
                <img className="mp-hardware-film" src="/product/hardware.webp?v=321.2" alt="" />
              </picture>
            </noscript>
          </div>
          <div className="mp-specs">
            <h3>{t("권장 사양", "Requirements", "设备要求", "推奨環境")}</h3>
            <ul>
              <li>
                {lang === "ko" ? kioskSystems.ios : "iOS / iPadOS 16+"} ·{" "}
                {t("기기 사전 등록", "pre-registration", "需预先注册", "事前登録")}
              </li>
              <li>{lang === "ko" ? kioskSystems.android : "Android 10+ · 64-bit"}</li>
              <li>{lang === "ko" ? kioskSystems.windows : "Windows 10 (2004)+ · x64"}</li>
            </ul>
            <a
              href={prefix(lang) + guidePath + "#check-in"}
              aria-label={t(
                "기기별 설치 조건과 출석 방법",
                "Setup and check-in",
                "安装与签到",
                "導入とチェックイン",
              )}
            >
              {t("설치 안내", "Setup", "安装指南", "導入ガイド")}
              <ChevronRight aria-hidden size={14} />
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
