import { headers } from "next/headers";
import { connection, userAgent } from "next/server";
import { Plus } from "lucide-react";
import { EnrollmentScene } from "@/components/home/EnrollmentScene";
import { DeskFilm } from "./DeskFilm";
import { ConsoleTour } from "@/components/home/ConsoleTour";
import { KioskScene } from "@/components/home/KioskScene";
import { SiteFooter, Slogan } from "@/components/home/SiteFooter";
import { TabletScene } from "@/components/home/TabletScene";

import { ServiceIntro } from "@/components/home/ServiceIntro";
import { SiteHeader } from "@/components/home/SiteHeader";
import { navigation, prefix, words, type Language } from "@/lib/publicLocale";
import { DocumentData } from "../public/Documents";
import { SectionRail } from "./SectionRail";
import { PublicData } from "@/components/home/PublicData";

// The public document is shared by Macs and iPads in desktop mode. Measure the
// longer Mac film before native scroll restoration. On reload WebKit can prefer
// the last menu fragment even after the reader has scrolled past it. Put the
// fragment back in SiteHeader after restoration, without following it again.
const prepareReadingPosition = `(() => {
  const marker = document.currentScript;
  if (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2) marker.dataset.mac = "";
  if (!/^#[a-z][a-z0-9-]*$/.test(location.hash)) return;
  const navigation = performance.getEntriesByType("navigation")[0];
  const reload = navigation ? navigation.type === "reload" : performance.navigation?.type === 1;
  if (reload) {
    marker.dataset.fragment = location.hash;
    history.replaceState(history.state, "", location.href.split("#")[0]);
  }
})();`;

const koreanFAQ = [
  ["휴대폰으로 QR 출석은 어떻게 하나요?",
   "회원 웹에 로그인하고 이름이 표시된 곳에서 ‘QR 생성’을 누르세요. 키오스크에서 ‘QR 출석’을 선택하고 휴대폰에 뜬 코드를 키오스크 카메라에 보여 주세요. 시간이 지나면 ‘QR 다시 발급’을 누르면 돼요. 키오스크에 ‘회원 로그인’이 보이면 아이디와 비밀번호로도 출석할 수 있어요. 두 방법 모두 베이직부터 지원해요.", "qr-attendance"],
  ["행사 신청을 받으면 참가자 정보는 어디서 보나요?",
   "관리자 페이지에서 ‘행사 신청’을 열고 행사를 선택하세요. 행사별 명단에서 참가자가 남긴 답변을 보고, 선택형 질문은 항목별 응답 수를 비교할 수 있어요.", "event-answers"],
  ["회원가입과 신청서에 서로 다른 질문을 넣을 수 있나요?",
   "네. 관리자가 양식마다 질문과 순서, 필수 여부를 정할 수 있어요. 예를 들어 회원가입에는 소속을, 대관 신청에는 필요한 장비를, 행사 참가 신청에는 관심 분야를 물어볼 수 있어요.", "form-fields"],
  ["인터넷이 끊겨도 출석이 되나요?",
   "오프라인 출석을 허용한 지점에서는 기기에 저장된 권한이 유효한 동안 얼굴인식으로 출석할 수 있어요. 기록은 연결이 복구되면 전송돼요. QR 출석과 회원 로그인, 예약 확인, 신청 접수에는 인터넷 연결이 필요해요.", "offline"],
  ["얼굴 사진이 관리자에게 보이나요?",
   "사진이나 카메라 영상은 서버로 전송하지 않아요. 기기에서 추출한 얼굴 특징값은 서버에서 사용자 정보와 분리해 암호화해요. 관리자는 이름과 소속, 출석·예약 내역을 확인할 수 있지만 얼굴 사진이나 특징값은 볼 수 없어요.", "privacy"],
  ["기관에서 쓰는 양식으로 자료를 출력할 수 있나요?",
   "지정 서식 PDF 출력은 모든 등급에서, 지정 서식 Excel 출력은 스탠다드부터 맞춤 제작할 수 있어요.", "exports"],
  ["우리 기관에 필요한 기능을 추가할 수 있나요?",
   "네. 소개한 화면과 기능은 예시예요. 회원가입과 신청서 항목은 관리자가 직접 바꿀 수 있고, 새로운 기능이나 기관만의 업무 절차는 협의 후 추가할 수 있어요.", "customization"],
  ["구매 비용과 유지보수비는 어떻게 다른가요?",
   "구매 비용은 처음 도입할 때 내는 금액이고, 유지보수비는 도입 후 서비스 관리와 정기 점검에 드는 비용이에요. 월 유지보수비는 모든 등급에서 10만 원이며 서버비와 부가세는 별도예요.", "costs"],
] as const;

export async function Landing({lang}: {lang: Language}) {
  const n = navigation(lang);
  const t = words(lang);
  const questions = lang === "ko" ? koreanFAQ : [
    [t("", "How do I check in with my phone?", "如何用手机签到？", "スマホでチェックインするには？"),
     t("", "Sign in on the member website and generate a QR code next to your name. Select QR check-in on the kiosk and show the code to its camera. Refresh expired codes or sign in with your ID if available.", "登录会员网站，在姓名旁生成二维码。选择终端的扫码签到并出示二维码。过期后请重新生成，也可使用已启用的账号登录。", "会員サイトにログインし、名前の横でQRコードを発行します。端末でQRチェックインを選び、カメラにかざしてください。期限が切れたら再発行できます。"), koreanFAQ[0][2]],
    [t("", "Where can I see event responses?", "在哪里查看活动回复？", "イベントの回答はどこで確認できますか？"),
     t("", "Open an event in the admin console to see each participant’s answers and totals by choice.", "在管理页面选择活动，即可查看每位参加者的回答和各选项的统计。", "管理画面のイベントを開くと、参加者ごとの回答と選択肢別の集計が確認できます。"), koreanFAQ[1][2]],
    [t("", "Can each form have different questions?", "每种表单可以设置不同的问题吗？", "フォームごとに質問を変えられますか？"),
     t("", "Yes. Set the fields, order and required questions separately for registration, bookings and events.", "可以分别设置注册、预约和活动表单的问题、顺序及必填项。", "会員登録、予約、イベントごとに質問、順序、必須項目を設定できます。"), koreanFAQ[2][2]],
    [t("", "Does check-in work offline?", "离线时能签到吗？", "オフラインでも利用できますか？"),
     t("", "Enabled locations can use face check-in while local permissions remain valid. Records sync on reconnection. QR codes, sign-in, bookings and applications need a connection.", "已启用离线签到且本地权限有效时可刷脸签到，联网后同步记录。二维码、登录、预约与申请需要网络。", "設定済みの拠点では端末の権限が有効な間、顔認証で出席を記録し、再接続時に同期します。QR、ログイン、予約、申請には接続が必要です。"), koreanFAQ[3][2]],
    [t("", "Can admins see my photo?", "管理员能看到我的照片吗？", "管理者は顔写真を見られますか？"),
     t("", "Images and video stay on the device. Facial features are encrypted separately. Admins can see attendance and bookings but cannot view photos or facial features.", "照片和视频不会上传。面部特征单独加密保存。管理员可以查看出席及预约记录，无法查看照片或特征值。", "写真や映像は送信せず、特徴量は分離して暗号化します。管理者は出席や予約を確認できますが、写真や特徴量は見られません。"), koreanFAQ[4][2]],
    [t("", "Can we use our reporting templates?", "能使用机构指定的格式吗？", "指定書式で出力できますか？"),
     t("", "Custom PDF formats are available on all plans. Custom Excel formats start with Standard.", "所有套餐均支持指定 PDF 格式，标准版及以上还支持指定 Excel 格式。", "PDFは全プラン、Excelはスタンダード以上で指定書式に対応します。"), koreanFAQ[5][2]],
    [t("", "Can we add features?", "能增加功能吗？", "機能は追加できますか？"),
     t("", "Admins can edit forms directly. Contact us about additional workflows or features.", "管理员可自行修改表单。其他流程或功能可联系协商。", "管理者がフォームを編集できます。独自の業務フローや機能もご相談ください。"), koreanFAQ[6][2]],
    [t("", "What does maintenance cost?", "维护费用是多少？", "保守費はいくらですか？"),
     t("", "After the initial purchase, maintenance is KRW 100,000 per month on all plans. Server fees and VAT are separate.", "除购买费外，所有套餐每月维护费均为 10 万韩元，服务器费用与增值税另计。", "初期費用に加え、全プラン共通で月額10万ウォンです。サーバー費と付加価値税は別途かかります。"), koreanFAQ[7][2]],
  ] as const;
  await connection();
  const requestHeaders = await headers();
  const { os } = userAgent({ headers: requestHeaders });
  return <div className="mp-site mp-flow" data-os={os.name === "Windows" ? "windows" : undefined}>
    <script nonce={requestHeaders.get("x-nonce") ?? undefined} suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: prepareReadingPosition }} />
    <a className="skip" href="#start">{n.skip}</a>
    {lang==="ko" ? <PublicData page="home" questions={questions}/> : <DocumentData lang={lang} path="" name="MovePass"/>}
    <SiteHeader lang={lang}/>
    <SectionRail lang={lang}/>
    <main>

      <KioskScene lang={lang}><Slogan lang={lang}/></KioskScene>
      <ServiceIntro lang={lang}/>
      <TabletScene lang={lang}/>
      <ConsoleTour lang={lang}/>
      <DeskFilm lang={lang}/>
      <EnrollmentScene lang={lang}/>
      <div className="mp-reading-edge" aria-hidden="true"/>
      <section id="faq" className="mp-faq mp-frame" aria-labelledby="faq-title">
        <h2 id="faq-title">{n.faq}</h2>
        <div>{questions.map(([title, text, answerId]) =>
          <details key={title} name="questions">
            <summary>{title}<Plus size={24} strokeWidth={1.7} aria-hidden="true"/></summary>
            <p id={answerId}>{text}{answerId === "costs" && <> <a href={prefix(lang)+"/pricing"}>{n.prices}</a></>}</p>
          </details>)}</div>
      </section>
    </main>
    <SiteFooter lang={lang}/>
  </div>;
}
