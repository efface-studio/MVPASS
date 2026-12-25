"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { ChevronRight, ScanQrCode, CircleUserRound, DoorOpen, CalendarDays, Box } from "lucide-react";
import { prefix, words, type Language } from "@/lib/publicLocale";
import { guidePath } from "@/lib/publicSite";
import { kioskSystems } from "@/lib/install";
import { IPhoneScreen } from "./PhoneScene";
import { useScrollFilm } from "./useScrollFilm";

function Laptop({lang}: {lang: Language}) {
  const t = words(lang);
  return <div className="mp-notebook">
    <Image src="/product/laptop.webp" alt="" width={1440} height={784} unoptimized/>
    <div className="mp-laptop-display">
      <Image src="/mvpass.svg" alt="" width={120} height={34} unoptimized/>
      <b>{t("이용할 서비스를 선택하세요","Select a service","请选择服务","サービスを選択してください")}</b>
      <div>
        <span><ScanQrCode/>{t("QR 출석","QR check-in","扫码签到","QR受付")}</span>
        <span><CircleUserRound/>{t("회원 로그인","Sign in","会员登录","ログイン")}</span>
      </div>
      <div>
        <span><DoorOpen/>{t("장소 대관","Rooms","场地预约","施設予約")}</span>
        <span><CalendarDays/>{t("행사 신청","Events","活动报名","イベント")}</span>
        <span><Box/>{t("물품 대여","Equipment","物品借用","備品貸出")}</span>
      </div>
    </div>
  </div>;
}

export function TabletScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const scene = useRef<HTMLDivElement>(null);
  useScrollFilm(scene, "hardware");
  const [device, select] = useState("all");
  const systems = [
    ["ios", "iOS", t("아이폰 · 아이패드","iPhone · iPad","iPhone · iPad","iPhone · iPad"),
      (lang==="ko" ? kioskSystems.ios : "iOS / iPadOS 16+") + " · " + t("기기 사전 등록","pre-registration required","需预先注册","事前登録")],
    ["android","Android",t("갤럭시 폰 · 탭","Galaxy · Tab","Galaxy · Tab","Galaxy · Tab"),
      lang==="ko" ? kioskSystems.android : "Android 10+ · 64-bit"],
    ["windows","Windows","Windows PC",lang==="ko" ? kioskSystems.windows : "Windows 10 (2004)+ · x64"],
  ] as const;
  return <section className="mp-tablets" id="tablets" aria-labelledby="tablet-title">
    <div ref={scene} data-track>
      <div className="mp-tablet-stage" data-take>
        <video className="mp-hardware-film" muted playsInline preload="auto" aria-hidden="true"/>
        <div className="mp-frame">
          <div className="mp-device-copy">
            <h2 id="tablet-title">{lang==="ko" ? <>키오스크를 따로 <br/>살 필요 없어요.</> : t("", "Use devices you already own.", "无需另购自助终端。", "専用端末の購入は不要です。")}</h2>
            <p>{t("지금 쓰는 스마트폰이나 태블릿, Windows PC에 무브패스를 설치하면 바로 출석을 받을 수 있어요.", "Turn a phone, tablet or Windows PC into a check-in kiosk.", "用现有手机、平板电脑或 Windows 电脑即可签到。", "スマホ、タブレット、Windows PC で出席を記録できます。")}</p>
          </div>
        </div>
      </div>
    </div>
    <div className="mp-frame mp-compatibility" data-device={device}>
      <div className="mp-device-show" aria-hidden="true">
        <div className="mp-devices">
          <div className="mp-tab-back"><span /></div>
          <div className="mp-tablet">
            <Image src="/product/ipad-ready.webp?v=174" alt="" width={1536} height={2198} unoptimized/>
          </div>
          <div className="mp-galaxy">
            <i/><i/><i/>
            {device==="android" && <Image src="/product/ready.webp" alt="" width={900} height={1400} unoptimized/>}
          </div>
          <div className="mp-phone"><IPhoneScreen/></div>
          {device==="windows" && <Laptop lang={lang}/>}
        </div>
      </div>
      <div className="mp-specs">
        <h3>{t("권장 사양", "Device requirements", "设备要求", "推奨環境")}</h3>
        <div className="mp-device-options" role="group" aria-label={t("기기 선택","Select a device","选择设备","端末選択")}>
          {([["all",t("전체","All","全部","すべて")], ...systems] as const).map(([id,label]) =>
            <button type="button" key={id} aria-pressed={device===id} onClick={()=>select(id)}>{label}</button>)}
        </div>
        <dl aria-live="polite">
          {systems.map(([id,,name,spec])=>
            <div key={id} data-active={device==="all" || id===device}><dt>{name}</dt><dd>{spec}</dd></div>
          )}
        </dl>
        <a href={prefix(lang)+guidePath + "#check-in"}>{t("기기별 설치 조건과 출석 방법", "Setup and check-in", "安装与签到", "導入とチェックイン")}<ChevronRight aria-hidden size={16}/></a>
      </div>
    </div>
  </section>;
}
