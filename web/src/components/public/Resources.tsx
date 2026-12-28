import { ArrowUpRight, ChevronRight } from "lucide-react";
import { notFound } from "next/navigation";
import { navigation, prefix, words, type Language } from "@/lib/publicLocale";
import { SiteFooter } from "../home/SiteFooter";
import { SiteHeader } from "../home/SiteHeader";
import { PlanOverview } from "../home/PlanOverview";
import { planNames, websiteFees } from "../home/plans";
import { documentMetadata, DocumentData } from "./Documents";

type Locale = Exclude<Language, "ko">;
export function resourceDocument(lang:Locale,slug:string[]) {
  const n=navigation(lang);
  const t=words(lang);
  const base=prefix(lang);
  const guide=base+"/guide";
  const topics=[
    ["qr-attendance",t("","QR check-in","二维码签到","QRチェックイン"),
      t("","Sign in to your organization’s member website. Generate a QR code next to your name and select QR check-in on the kiosk.","登录所属机构的会员网站，在姓名旁生成二维码，选择终端的扫码签到。","所属施設の会員サイトにログインし、名前の横でQRコードを発行します。端末でQR受付を選びます。"),
      t("","Show the code on your screen to the camera. Generate a fresh code if it expires. If enabled, ID and password also work.","向终端摄像头出示二维码。过期后请重新生成。若已启用，也可用账号和密码签到。","画面のコードをカメラにかざします。期限切れのときは再発行してください。設定によってはIDとパスワードも利用できます。"),"attendance"],
    ["entry-exit",t("","Entry and exit","出入管理","入退館管理"),
      t("","Set capacity and hours for each site. Register members, guests or the number of people in a group at reception.","设置各地点的容量和开放时间。在现场登记会员、访客或团体人数。","拠点ごとに定員と利用時間を設定し、会員、ゲスト、団体の人数を受け付けます。"),
      t("","Record departures as well as arrivals. Check current occupancy and compare visits by site in the admin console.","同时记录入场与离场。在管理页面查看在场人数和各地点的到访记录。","入館と退館の両方を記録します。管理画面で在館人数と拠点別の履歴を確認します。"),"console"],
    ["youth-center",t("","Youth centers","青少年中心","青少年センター"),
      t("","For a club concert, set rehearsal room hours, capacity and cancellation deadlines. Check available microphones for the booking period.","举办社团演出时，先设置排练室开放时间、人数上限和取消期限，再查看可借用的麦克风。","クラブの発表会なら、練習室の利用時間、定員、キャンセル期限を設定し、マイクの在庫を確認します。"),
      t("","Choose required questions for the event and manage the waiting list. Confirm participation on site and record returns after the event.","按活动设置必填问题与候补名单。现场确认出席，活动后登记归还。","イベントで必須の質問とキャンセル待ちを設定。現地で出席を確認し、終了後は備品の返却を記録します。"),"console"],
    ["reports",t("","Reporting","业绩报告","実績報告"),
      t("","Select a period. Check attendance, participants, room usage and equipment loans separately, then review monthly and quarterly totals.","选择统计期间，分别核对签到、活动参加者、场地使用和物品借用记录，并查看月度与季度合计。","対象期間を選択し、出席、参加人数、施設利用、貸出件数を分けて月別・四半期別に確認します。"),
      t("","For a custom report, send a blank template without personal information. PDF is available on every plan and Excel from Standard.","定制报表请发送不含个人信息的空白模板。所有套餐均支持 PDF，标准版起支持 Excel。","指定書式をご希望の際は個人情報のない空の見本をお送りください。PDFは全プラン、Excelはスタンダード以上で対応します。"),"overview"],
  ] as const;
  const pricing=slug[0]==="pricing";
  const topic=topics.find(([id])=>id===slug[1]);
  if (pricing ? slug.length!==1 : slug[0]!=="guide" || slug.length>2 || (slug.length>1 && !topic)) notFound();
  const title=pricing?n.prices:topic?.[1]??n.guide;
  const path="/"+slug.join("/");
  const intro=pricing?t("","Pay upfront or in 12 or 36 monthly installments. Prices are in KRW. VAT and hosting are separate.","支持全款或分 12、36 个月支付。价格单位为韩元，增值税和服务器费用另计。","一括または12・36回払い。金額は韓国ウォンで、付加価値税とサーバー費は別途かかります。"):
    topic?.[2]??t("","Set up check-in, bookings, events and reporting for your organization.","设置机构的签到、预约、活动及报告。","施設に合わせて受付、予約、イベント、報告の仕組みを設定します。");
  const details=[
    t("","QR, member login and staff check-in, event forms and lists, custom PDF reports, attendance exports and access logs.","扫码、会员及人工签到、活动表单和名单、指定 PDF、签到导出及审计记录。","QR・会員・手動受付、イベント申請と名簿、指定PDF、出席記録の出力、監査ログ。"),
    t("","Basic plus multi-site management, bookings, room rules, equipment returns, group visits, waiting lists and custom Excel reports.","含基础版及多地点管理、预约与场地规则、物品归还、团体登记、活动候补和指定 Excel。","基本機能に加え、複数拠点、施設予約と利用規則、備品返却、団体受付、キャンセル待ち、指定Excel。"),
    t("","Standard plus facial enrollment, face check-in, booking verification and offline attendance sync.","含标准版以及人脸注册、刷脸签到、预约验证与离线签到同步。","スタンダードに加え、顔登録、顔認証での出席と予約確認、オフライン記録の同期。"),
  ];
  const money=(value:number)=>value.toLocaleString("en-US")+" KRW";
  if(pricing) return {metadata:documentMetadata(lang,path,title,intro),content:
    <div className="mp-site" lang={lang}>
      <a className="skip" href="#pricing">{n.skip}</a>
      <DocumentData lang={lang} path={path} name={title}/>
      <SiteHeader lang={lang} page="pricing"/>
      <div className="mp-reading-edge" aria-hidden="true"/>
      <main id="pricing" className="mp-pricing mp-frame" aria-labelledby="pricing-title">
        <PlanOverview lang={lang}/>
        <section className="mp-documents mp-plan-overview">
          <h2>{t("","Features by plan","套餐功能","プラン別の機能")}</h2>
          <div>{details.map((description,index)=><section key={description}>
            <h3>{planNames(lang)[index]}</h3><p>{description}</p>
          </section>)}</div>
        </section>
        <section className="mp-documents">
          <h2>{t("","Optional website","可选网站","ウェブサイト追加")}</h2>
          <div>
            <p>{money(websiteFees[12])} × 12　/　{money(websiteFees[36])} × 36</p>
            <a href={base+"/contact?topic=website"}>{n.contact}<ArrowUpRight size={16} aria-hidden/></a>
          </div>
        </section>
      </main>
      <SiteFooter lang={lang} home={base}/>
    </div>};
  return {metadata:documentMetadata(lang,path,title,intro),content:
    <div className="mp-site mp-docs">
      <a className="skip" href="#document">{n.skip}</a>
      <DocumentData lang={lang} path={path} name={title}/>
      <SiteHeader lang={lang} page="guide"/>
      <main id="document" className="mp-document mp-frame">
        <header><a href={topic?guide:base}>{topic?"← "+n.guide:"MovePass"}</a>
          <h1>{title}</h1><p>{intro}</p></header>
        {topic?<><p>{topic[3]}</p><aside><a href={base+"#"+topic[4]}>{n.home}<ChevronRight/></a></aside></>:
        <>
          <div className="mp-document-list" id="work">{topics.map(([id,name,desc],i)=>
            <a href={guide+"/"+id} key={id}><strong>0{i+1}</strong><div><h2>{name}</h2><p>{desc}</p></div><ChevronRight/></a>)}</div>
          <aside id="check-in"><a href={base+"#tablets"}>{n.devices}<ChevronRight/></a>
            <span>iOS / iPadOS 16+ · Android 10+ (64-bit) · Windows 10 (2004)+ x64</span></aside>
        </>}
        <aside><a href={base+"/contact"}>{n.contact}<ArrowUpRight size={16}/></a></aside>
      </main>
      <SiteFooter lang={lang} home={base}/>
    </div>};
}
