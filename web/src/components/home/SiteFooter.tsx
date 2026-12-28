import { FooterTide } from "./FooterTide";
import { publisher } from "@/lib/publicSite";
import { navigation, prefix, words, type Language } from "@/lib/publicLocale";
import { Wordmark } from "../Wordmark";
import { LanguagePicker } from "./LanguagePicker";

export function Slogan({ lang = "ko" }: { lang?: Language }) {
  return <span className="mp-slogan">{words(lang)("두 손 가볍게.", "", "轻松出行。", "手ぶらで、軽やかに。")}
    <span lang="en">Just show up.</span></span>;
}
export const slogan = <Slogan/>;

export function SiteFooter({ home = "", lang = "ko" }: { home?: string; lang?: Language }) {
  const t = words(lang);
  const n = navigation(lang);
  const base = prefix(lang);
  const mail = "mailto:" + publisher.email;
  const groups = [
    [t("서비스", "MovePass", "服务", "サービス"), [
      [n.home, home+"#overview"], [n.devices, home+"#tablets"],
      [n.admin, home+"#console"],
    ]],
    [t("이용 안내", "Resources", "使用帮助", "ご利用案内"), [
      [n.guide, base+"/guide"], [t("업무별 안내","Workflows","业务指南","業務別ガイド"), base+"/guide#work"],
      [n.prices, base+"/pricing"], [n.faq, home+"#faq"], [n.login, "/admin"],
    ]],
    [t("약관 및 정책","Legal & privacy","条款与政策","規約・ポリシー"), [
      [n.policies, base+"/policies"], [n.privacy, base+"/policies/privacy"], [n.terms, base+"/policies/terms"],
      [n.cookies, base+"/policies/cookies"], [n.face, base+"/policies/face"],
    ]],
    [t("문의", "Contact", "联系", "お問い合わせ"), [
      [n.contact, base+"/contact"],
      [t("제휴 문의","Partnerships","商务合作","提携のご相談"), mail+"?subject=MovePass%20Partnership"],
      [t("이페이스 홈페이지","Visit efface","efface 官网","efface 公式サイト"), "https://efface.dev"],
    ]],
  ] as const;
  return <footer className="mp-footer" id="footer">
    <FooterTide/>
    <div className="mp-frame">
      <div className="mp-foot-grid">
        <div className="mp-foot-id">
          <a className="mp-footer-brand" href={home + "#start"} aria-label={"MovePass " + n.home}>
            <Wordmark width={196} alt="MVPASS"/>
          </a>
          <Slogan lang={lang}/>
        </div>
        {groups.map(([title, links]) => <nav key={title} aria-label={title}>
          <h3>{title}</h3>
          {links.map(([name, href]) => <a key={href} href={href}>
            {name === n.privacy ? <strong>{name}</strong> : name}
          </a>)}
        </nav>)}
      </div>
      <div className="mp-foot-info">
        <address>
          <dl>
            <div><dt>{t("상호","Operator","运营方","運営者")}:</dt><dd>
              <a className="mp-efface" href="https://efface.dev">
                <svg viewBox="5 5 22 22" width="18" height="18" aria-hidden="true">
                  <rect x="5.5" y="5.5" width="13" height="13" rx="3.6" fill="#0a0a0b"/>
                  <rect x="13.5" y="13.5" width="13" height="13" rx="3.6" fill="#3b62e5"/>
                </svg>{publisher.name} ({publisher.alias})
              </a></dd></div>
            <div><dt>{t("대표","Representative","代表","代表者")}:</dt><dd>{lang==="ko" ? publisher.representative : "Jiwan Seo"}</dd></div>
            <div><dt>{t("주소","Address","地址","所在地")}:</dt><dd>{lang==="ko" ? "서울특별시 구로구 디지털로32가길 96" : "96, Digital-ro 32ga-gil, Guro-gu, Seoul, Korea"}</dd></div>
            <div><dt>{t("사업자등록번호","Business registration","营业登记号","事業者登録番号")}:</dt>
              <dd className="mp-business">245-08-03396
                <a href="https://moneypin.biz/bizno/detail/2450803396/" target="_blank" rel="noopener noreferrer">
                  {t("사업자정보확인","View business details","查看企业信息","事業者情報を確認")}
                </a>
              </dd>
            </div>
            <div><dt>{t("문의","Contact","邮箱","連絡先")}:</dt><dd><a href={mail}>{publisher.email}</a></dd></div>
          </dl>
          <small>Copyright © efface. All rights reserved.</small>
        </address>
        <LanguagePicker lang={lang}/>
      </div>
    </div>
  </footer>;
}
