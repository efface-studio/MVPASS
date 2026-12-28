import { prefix, words, type Language } from "../lib/publicLocale";
import { notice, type Context } from "./messages";

type Props = {
  code: number;
  context?: Context;
  lang?: Language;
  logo?: string;
  onRetry?: () => void;
};

function Arrow({ up = false }: { up?: boolean }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2">
    <path d={up ? "M6 18 18 6M6 6h12v12" : "M4 12h16m-7-7 7 7-7 7"} />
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
    <label>
      <input required name="organization" placeholder="기관 주소" aria-label="기관 주소" aria-describedby="mp-suffix mp-message"
        autoCapitalize="none" spellCheck={false} maxLength={120} enterKeyHint="go" />
      <span id="mp-suffix">.mvpass.kr</span>
    </label>
    <p id="mp-message" role="alert" />
    <button className="mp-action" type="submit">기관으로 이동<Arrow/></button>
  </form>;
}

// This component is also rendered to static HTML. The error document never
// receives a raw error, request URL, tenant data or server-provided message.
export function Recovery({ code, lang = "ko", context = "page", logo = "/mvpass.svg", onRetry }: Props) {
  const t = words(lang);
  const home = "https://mvpass.kr" + (prefix(lang) || "/");
  const { title, detail, retry } = notice(code, context, lang);
  const tenant = context === "tenant";
  const signIn = context === "signIn";
  const retryLabel = t("다시 불러오기", "Reload page", "重新加载", "再読み込み");
  const back = t("무브패스 홈으로", "Go to MovePass", "返回 MovePass 首页", "MovePass ホームへ");
  return <div className="mp-recovery" lang={lang} data-status={code} data-context={context}>
    <header>
      <a href={home} aria-label={back}>
        <svg className="mp-logo" viewBox="0 0 2084 590" aria-hidden="true">
          <image width="2084" height="590" href={logo}/>
        </svg>
      </a>
      <a href={"https://mvpass.kr" + (prefix(lang) || "/") + "#faq"}>
        {t("자주 묻는 질문", "FAQ", "常见问题", "よくある質問")}<Arrow up/>
      </a>
    </header>
    <main tabIndex={-1} aria-labelledby="mp-heading">
      <StatusCode code={code}/>
      <section>
        <h1 id="mp-heading">{title}</h1>
        <p>{detail}</p>
        {tenant && <noscript>기관 주소를 직접 입력하거나 자바스크립트를 켜고 다시 시도해 주세요.</noscript>}
        {tenant && <AddressForm/>}
        <div className="mp-actions">
          {retry && (onRetry
            ? <button className="mp-action" type="button" onClick={onRetry}>{retryLabel}</button>
            : <a className="mp-action" href="">{retryLabel}</a>)}
          <a className={retry || tenant ? "mp-return" : "mp-action"} href={home}>
            {back}{!retry && !tenant && <Arrow/>}
          </a>
          {!tenant && !retry && !signIn && <a className="mp-return" href={"https://mvpass.kr" + prefix(lang) + "/guide"}>
            {t("이용 가이드", "View guide", "使用指南", "利用ガイド")}
          </a>}
        </div>
      </section>
    </main>
  </div>;
}
