import { ArrowLeft, ArrowRight } from "lucide-react";
import { notFound } from "next/navigation";
import { PublicData } from "@/components/home/PublicData";
import { SiteFooter } from "@/components/home/SiteFooter";
import { SiteHeader } from "@/components/home/SiteHeader";
import { guidePath, handbooks, pricingPath, publicMetadata, type Handbook } from "@/lib/publicSite";
import { instructions } from "./instructions";
import "../../home.css";
import "../guide.css";

type Props = { params: Promise<{topic: string}> };

function isHandbook(topic: string): topic is Handbook {
  return Object.hasOwn(handbooks, topic);
}

async function handbook(params: Props["params"]) {
  const {topic} = await params;
  if (!isHandbook(topic)) notFound();
  return topic;
}

export async function generateMetadata({params}: Props) {
  return publicMetadata(await handbook(params));
}

export default async function WorkGuide({params}: Props) {
  const key = await handbook(params);
  const {headline, intro, sections, more} = instructions[key];
  return <div className="mp-site">
    <a className="skip" href="#guide">본문으로 이동</a>
    <PublicData page={key}/>
    <SiteHeader page={key}/>
    <div className="mp-reading-edge" aria-hidden="true"/>
    <main className="mp-frame mp-handbook" id="guide">
      <header>
        <a className="mp-parent-link" href={guidePath + "#work"}><ArrowLeft aria-hidden/>무브패스 도입 가이드</a>
        <h1>{headline}</h1>
        <p className="mp-work-intro">{intro}</p>
      </header>
      <div>
        <nav aria-label="본문 목차">
          {sections.map(({id, label}, i) => <a key={id} href={"#" + id}>
            <span aria-hidden>0{i+1}</span>{label}
          </a>)}
        </nav>
        <article aria-label={handbooks[key].label}>
          {sections.map(({id, title, body, example}) => <section key={id} id={id}>
            <h2>{title}</h2>
            {body}
            {example && <aside className="mp-work-example"><p><strong>예를 들어</strong> {example}</p></aside>}
          </section>)}
          <section>
            <h2>이어서 보기</h2>
            <a href={guidePath + "/" + more}>{handbooks[more].label}<ArrowRight aria-hidden/></a>
            <a href={pricingPath}>등급별 기능과 비용<ArrowRight aria-hidden/></a>
          </section>
        </article>
      </div>
    </main>
    <SiteFooter home="/"/>
  </div>;
}
