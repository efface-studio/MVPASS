import { navigation, prefix, words, type Language } from "@/lib/publicLocale";
import { SiteFooter } from "../home/SiteFooter";
import { SiteHeader } from "../home/SiteHeader";
import { ContactForm } from "./ContactForm";
import { documentMetadata, DocumentData } from "./Documents";
import "../../app/contact/contact.css";

export function contactDocument(lang: Language) {
  const t = words(lang);
  const n = navigation(lang);
  const base = prefix(lang);
  const home = base || "/home";
  const intro = t(
    "운영 중인 공간과 필요한 기능을 알려 주세요. 담당자가 전화나 이메일로 도입 방법과 비용을 안내해 드립니다.",
    "Tell us about your space and the features you need. We’ll contact you by phone or email with setup options and pricing.",
    "请告诉我们您的使用场所和所需功能。我们会通过电话或邮件介绍使用方案与费用。",
    "ご利用の施設や必要な機能をお知らせください。担当者が導入方法と費用を電話またはメールでご案内します。",
  );
  return {
    metadata: documentMetadata(lang, "/contact", n.contact, intro),
    content: (
      <div className="mp-site mp-contact-page" lang={lang}>
        <a className="skip" href="#contact">
          {t("본문으로 이동", "Skip to content", "跳至正文", "本文へ")}
        </a>
        <DocumentData lang={lang} path="/contact" name={n.contact} />
        <SiteHeader lang={lang} page="contact" />
        <div className="mp-reading-edge" aria-hidden="true" />
        <main id="contact" className="mp-inquiry mp-frame">
          <header>
            <h1>{n.contact}</h1>
            <p>{intro}</p>
            <a href={base + "/pricing"}>
              {t("요금제 비교하기", "Compare plans", "比较套餐", "料金プランを比較")}{" "}
              <span aria-hidden="true">→</span>
            </a>
          </header>
          <ContactForm lang={lang} />
        </main>
        <SiteFooter home={home} lang={lang} />
      </div>
    ),
  };
}
