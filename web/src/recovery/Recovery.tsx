import { prefix, words, type Language } from "../lib/publicLocale";
import { notice, type Context } from "./messages";

type Props = {
  code: number;
  context?: Context;
  lang?: Language;
  logo?: string;
  onRetry?: () => void;
};

const icons = {
  home: "M3.5 9.8 12 3l8.5 6.8v9.4A1.8 1.8 0 0 1 18.7 21H15v-7H9v7H5.3a1.8 1.8 0 0 1-1.8-1.8Z",
  retry: "M4 5v5h5M4.2 10a8.1 8.1 0 1 1 .9 6.2",
  forward: "M4 12h16m-7-7 7 7-7 7",
  external: "M6 18 18 6M6 6h12v12",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9">
    <path d={icons[name]}/>
  </svg>;
}

function StatusCode({ code }: { code: number }) {
  return <div className="mp-code" role="img" aria-label={String(code)}>
    {[...String(code)].map((value, position) =>
      <span key={position} className="mp-digit" data-digit={value} aria-hidden="true">
        <span>{value}</span>
      </span>)}
  </div>;
}

function AddressForm() {
  return <form id="mp-address" className="mp-address" hidden autoComplete="off">
    <div className="mp-field">
      <input required name="organization" placeholder="기관 주소" aria-label="기관 주소" aria-describedby="mp-suffix mp-message"
        autoCapitalize="none" spellCheck={false} maxLength={120} enterKeyHint="go" />
      <span id="mp-suffix">.mvpass.kr</span>
      <button type="submit" aria-label="기관으로 이동"><Icon name="forward"/></button>
    </div>
    <p id="mp-message" role="alert" />
  </form>;
}

// This component is also rendered to static HTML. The error document never
// receives a raw error, request URL, tenant data or server-provided message.
export function Recovery({ code, lang = "ko", context = "page", logo = "/mvpass.svg", onRetry }: Props) {
  const t = words(lang);
  const home = "https://mvpass.kr" + (prefix(lang) || "/");
  const { title, detail, retry } = notice(code, context, lang);
  const tenant = context === "tenant";
  const retryLabel = t("다시 불러오기", "Reload page", "重新加载", "再読み込み");
  const back = t("무브패스 홈으로", "Go to MovePass", "返回 MovePass 首页", "MovePass ホームへ");
  const toHome = t("홈으로 가기", "Go home", "返回首页", "ホームに戻る");
  const action = retry ? <><Icon name="retry"/>{retryLabel}</> : <><Icon name="home"/>{toHome}</>;
  return <div className="mp-recovery" lang={lang} data-status={code} data-context={context}>
    <header>
      <a href={home} aria-label={back}>
        <svg className="mp-logo" viewBox="0 0 2084 590" aria-hidden="true">
          <image width="2084" height="590" href={logo}/>
        </svg>
      </a>
      <nav>
        {retry || tenant
          ? <a href={home}>{toHome}</a>
          : <a href={"https://mvpass.kr" + prefix(lang) + "/guide"}>{t("이용 가이드", "Guide", "使用指南", "利用ガイド")}</a>}
        <a href={home + "#faq"} aria-label={t("자주 묻는 질문", "FAQ", "常见问题", "よくある質問")}>
          <span>{t("자주 묻는 질문", "FAQ", "常见问题", "よくある質問")}</span>
          <span className="mp-short">FAQ</span><Icon name="external"/>
        </a>
      </nav>
    </header>
    <main tabIndex={-1} aria-labelledby="mp-heading">
      <StatusCode code={code}/>
      <section>
        <h1 id="mp-heading">{title}</h1>
        <p>{detail}</p>
        {tenant && <noscript>기관 주소를 직접 입력하거나 자바스크립트를 켜고 다시 시도해 주세요.</noscript>}
        {tenant && <AddressForm/>}
        {context !== "offline" && <div className="mp-actions">
          {retry && onRetry
            ? <button className="mp-action" type="button" onClick={onRetry}>{action}</button>
            : <a className="mp-action" href={retry ? "" : home}>{action}</a>}
        </div>}
      </section>
    </main>
  </div>;
}
