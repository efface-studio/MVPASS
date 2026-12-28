import { notFound } from "next/navigation";
import { contactDocument } from "@/components/public/Contact";
import { Landing } from "@/components/home/Landing";
import { isLanguage, words } from "@/lib/publicLocale";
import { documentMetadata, policyDocument } from "@/components/public/Documents";
import { resourceDocument } from "@/components/public/Resources";
import "../../home.css";
import "../../reception.css";
import "../../pricing/pricing.css";
import "../../pricing/estimate.css";

type Route = {locale:string;slug?:string[]};
function resolveDocument({locale:lang,slug=[]}:Route) {
  if (!isLanguage(lang) || lang==="ko" || slug.some(part=>part.includes("/"))) notFound();
  if (!slug.length) {
    const text=words(lang)("","Manage attendance, events, room bookings and equipment loans.","管理签到、活动、场地和物品借用。","出席、イベント、施設予約、備品貸出をまとめて管理。");
    return {metadata:documentMetadata(lang,"","Just show up.",text),content:<Landing lang={lang}/>};
  }
  if (slug[0]==="policies") return policyDocument(lang,slug.slice(1));
  if (slug.length===1 && slug[0]==="contact") return contactDocument(lang);
  return resourceDocument(lang,slug);
}
export async function generateMetadata({params}:{params:Promise<Route>}) {
  return resolveDocument(await params).metadata;
}
export default async function Localized({params}:{params:Promise<Route>}) {
  return resolveDocument(await params).content;
}
