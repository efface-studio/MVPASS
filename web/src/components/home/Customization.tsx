import { prefix, words, type Language } from "@/lib/publicLocale";
import { guidePath } from "@/lib/publicSite";
import { ArrowUpRight } from "lucide-react";

export function Customization({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  return <div className="mp-customize">
    <p>{t("모든 화면과 기능은 예시예요. 기관에 맞춰 직접 설정하고, 필요한 기능은 협의 후 추가할 수 있어요.", "Screens and features are examples. Adjust the settings yourself or contact us to add features.", "所有画面和功能均为示例。可自行设置，也可协商增加功能。", "画面と機能は一例です。ご自身での設定や、機能追加のご相談が可能です。")}</p>
    <a href={prefix(lang)+guidePath}>{t("도입 가이드", "Get started", "使用指南", "導入ガイド")}<ArrowUpRight size={17} aria-hidden/></a>
    <a href={"mailto:contact@efface.dev?subject="+encodeURIComponent("MovePass 맞춤 기능 문의")}>
      {t("맞춤 기능 문의","Custom features","定制咨询","カスタマイズの相談")}<ArrowUpRight size={17} aria-hidden/>
    </a>
  </div>;
}
