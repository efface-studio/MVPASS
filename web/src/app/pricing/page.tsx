import { connection } from "next/server";
import { Pricing } from "@/components/home/Pricing";
import { SiteFooter } from "@/components/home/SiteFooter";
import { SiteHeader } from "@/components/home/SiteHeader";
import { publicMetadata } from "@/lib/publicSite";
import { PublicData } from "@/components/home/PublicData";
import "../home.css";
import "./pricing.css";
import "./estimate.css";

export const metadata = publicMetadata("pricing");

export default async function PricingPage() {
  await connection();
  return <div className="mp-site">
    <a className="skip" href="#pricing">본문으로 이동</a>
    <PublicData page="pricing"/>
    <SiteHeader page="pricing"/>
    <div className="mp-reading-edge" aria-hidden="true"/>
    <main><Pricing/></main>
    <SiteFooter home="/home"/>
  </div>;
}
