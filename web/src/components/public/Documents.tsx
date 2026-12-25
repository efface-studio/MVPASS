import { headers } from "next/headers";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowUpRight, ChevronRight, Cookie, FileText, ScanFace, ShieldCheck } from "lucide-react";
import { languages, navigation, prefix, words, type Language } from "@/lib/publicLocale";
import { policies, policyKeys, isPolicy } from "@/lib/policies";
import { origin, publisher, shareImage } from "@/lib/publicSite";
import { SiteHeader } from "../home/SiteHeader";
import { SiteFooter } from "../home/SiteFooter";
import "./documents.css";

export function documentMetadata(lang: Language, path: string, name: string, description: string): Metadata {
  const url = (language: Language) => origin + (prefix(language) + path || "/");
  const title = name + " | MovePass";
  return { title, description, robots:{index:true,follow:true},
    alternates:{canonical:url(lang),languages:Object.fromEntries(Object.keys(languages).map(code=>[code,url(code as Language)]))},
    openGraph:{url:url(lang),title,description,images:[shareImage]},
  };
}

export async function DocumentData({lang,path,name}:{lang:Language;path:string;name:string}) {
  const data={"@context":"https://schema.org","@type":"WebPage",name,inLanguage:lang,
    url:origin+(prefix(lang)+path||"/"),publisher:{"@type":"Organization",name:publisher.alias,url:"https://efface.dev"}};
  return <script type="application/ld+json" nonce={(await headers()).get("x-nonce")??undefined}
    dangerouslySetInnerHTML={{__html:JSON.stringify(data).replace(/</g,"\\u003c")}}/>;
}

const icons = { privacy:ShieldCheck, terms:FileText, cookies:Cookie, face:ScanFace };
export function policyDocument(lang:Language, parts:string[]) {
  const key=parts[0];
  if (parts.length>1 || (key && !isPolicy(key))) notFound();
  const t=words(lang);
  const n=navigation(lang);
  const base=prefix(lang)+"/policies";
  const path="/policies"+(key?"/"+key:"");
  const docs=policies(lang);
  const entry=key && isPolicy(key) ? docs[key] : undefined;
  const title=entry?.title ?? n.policies;
  const intro=entry?.intro ?? t("무브패스 이용 조건과 개인정보를 처리하는 방법을 확인하세요.",
    "Explore our terms and learn how MovePass handles your information.",
    "了解 MovePass 的使用条件和个人信息处理方式。",
    "MovePass のご利用条件と個人情報の取り扱いをご確認ください。");
  return { metadata:documentMetadata(lang,path,title,intro), content:
    <div className="mp-site mp-docs" lang={lang}>
      <a className="skip" href="#document">{n.skip}</a>
      <DocumentData lang={lang} path={path} name={title}/>
      <SiteHeader page="policies" lang={lang}/>
      <main className="mp-frame mp-document" id="document">
        <header>
          <a href={base}>{entry ? "← "+n.policies : "MovePass"}</a>
          <h1>{title}</h1>
          <p>{intro}</p>
          {entry && <time dateTime="2026-12-26">{t("시행일 2026년 12월 26일","Effective December 26, 2026","生效日期 2026年12月26日","施行日 2026年12月26日")}</time>}
        </header>
        {entry ? <div className="mp-document-body">
          <nav aria-label={n.policies}>{policyKeys.map(id=>
            <a key={id} aria-current={id===key?"page":undefined} href={base+"/"+id}>{docs[id].title}</a>)}</nav>
          <article>{entry.sections.map(([heading,...body],index)=>
            <section key={heading} id={"section-"+(index+1)}>
              <h2>{heading}</h2>{body.map(text=><p key={text}>{text}</p>)}
            </section>)}</article>
        </div> : <div className="mp-document-list">{policyKeys.map(id=>{
          const Icon=icons[id];
          return <a key={id} href={base+"/"+id}><Icon aria-hidden/>
            <div><h2>{docs[id].title}</h2><p>{docs[id].intro}</p></div><ChevronRight aria-hidden/></a>;
        })}</div>}
        <aside><strong>{t("정책 관련 문의","Policy questions","政策咨询","ポリシーに関するお問い合わせ")}</strong>
          <a href={"mailto:"+publisher.email}>{publisher.email} <ArrowUpRight size={17} aria-hidden/></a></aside>
      </main>
      <SiteFooter home={prefix(lang)||"/"} lang={lang}/>
    </div> };
}
