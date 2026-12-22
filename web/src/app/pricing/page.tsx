import { connection } from "next/server";
import { Pricing } from "@/components/home/Pricing";
import { SiteFooter } from "@/components/home/SiteFooter";
import { SiteHeader } from "@/components/home/SiteHeader";
import "../home.css";
import "./pricing.css";

export const metadata = {
  title: "MovePass | 가격 안내",
  description: "베이직, 스탠다드, 기관·단체·센터의 구매 비용과 월 유지보수비, 등급별 제공 기능을 비교하세요.",
};

export default async function PricingPage() {
  await connection();
  return <div className="mp-site">
    <a className="skip" href="#pricing">본문으로 이동</a>
    <SiteHeader pricing/>
    <div className="mp-reading-edge" aria-hidden="true"/>
    <main><Pricing/></main>
    <SiteFooter home="/home"/>
  </div>;
}
