"use client";

import Image from "next/image";
import { useState } from "react";
import { ArrowDown, ArrowRight, Check } from "lucide-react";
import { navigation, words, type Language } from "@/lib/publicLocale";
import { contactLink, planCodes } from "./contactLink";
import { CostEstimate } from "./CostEstimate";
import { monthlyCare, planNames, plans } from "./plans";

const terms = [0, 12, 36] as const;
const pictures = ["qr", "event", "face"] as const;

function highlights(lang: Language) {
  const t = words(lang);
  return [
    [
      t(
        "QR·회원 로그인·수동 출석",
        "QR, sign-in and staff check-in",
        "扫码、会员登录及人工签到",
        "QR・会員ログイン・手動での出席",
      ),
      t(
        "행사 신청과 참가자 관리",
        "Event forms and attendee lists",
        "活动报名和参与者管理",
        "イベント申込・参加者管理",
      ),
      t(
        "출석 기록 Excel 다운로드",
        "Excel attendance exports",
        "签到记录导出为 Excel",
        "出席記録の Excel 出力",
      ),
    ],
    [
      t(
        "베이직의 모든 기능",
        "Everything in Basic",
        "基础版全部功能",
        "ベーシックの全機能",
      ),
      t(
        "예약·장소 대관·물품 대여",
        "Bookings, rooms and equipment",
        "预约、场地租用和物品借用",
        "予約・施設利用・備品貸出",
      ),
      t(
        "여러 지점과 단체 입퇴장 관리",
        "Multiple sites and group visits",
        "多网点与团体出入管理",
        "複数拠点・団体の入退館管理",
      ),
    ],
    [
      t(
        "스탠다드의 모든 기능",
        "Everything in Standard",
        "标准版全部功能",
        "スタンダードの全機能",
      ),
      t(
        "얼굴 등록과 출석·예약 인증",
        "Face check-in and booking verification",
        "人脸注册、签到及预约验证",
        "顔登録・顔認証での出席と予約確認",
      ),
      t(
        "기기 간 동기화와 오프라인 출석",
        "Device sync and offline check-in",
        "跨设备同步和离线签到",
        "端末間の同期・オフライン出席",
      ),
    ],
  ];
}

export function PlanOverview({ lang = "ko" }: { lang?: Language }) {
  const t = words(lang);
  const n = navigation(lang);
  const names = planNames(lang);
  const included = highlights(lang);
  const [installments, setInstallments] = useState(false);
  const [period, setPeriod] = useState<12 | 36>(12);
  const selected = installments ? period : 0;
  const unit = t("원", " KRW", " 韩元", " ウォン");
  const price = (value: number) => value.toLocaleString("en-US") + unit;
  const perMonth = t("/월", "/mo", "/月", "/月");
  const labels = [
    t("일시 구매", "Upfront", "全款", "一括購入"),
    t("1년 분납", "12 months", "分 12 期", "12回払い"),
    t("3년 분납", "36 months", "分 36 期", "36回払い"),
  ];
  return (
    <>
      <header className="mp-offer-head">
        <div>
          <h1 id="pricing-title">{n.prices}</h1>
          <p>
            {t(
              "서비스 구매비에 월 유지보수비 ",
              "Maintenance costs ",
              "购买套餐后，每月另收维护费 ",
              "購入費のほかに毎月の保守費 ",
            )}
            {price(monthlyCare)}
            {t(
              "이 추가돼요.",
              " per month on every plan.",
              "。",
              " がかかります。",
            )}
          </p>
        </div>
        <fieldset className="mp-billing">
          <legend className="sr-only">
            {t(
              "서비스 구매 방법",
              "Payment schedule",
              "付款方式",
              "お支払い方法",
            )}
          </legend>
          {terms.map((months, index) => (
            <label key={months}>
              <input
                type="radio"
                name="billing"
                value={months}
                checked={months === selected}
                onChange={() => {
                  setInstallments(months !== 0);
                  if (months) setPeriod(months);
                }}
              />
              <span>{labels[index]}</span>
            </label>
          ))}
        </fieldset>
      </header>
      <div className="mp-offers">
        {plans.map((plan, index) => {
          const amount =
            selected === 0
              ? plan.purchase
              : selected === 12
                ? plan.split12
                : plan.split36;
          const code = planCodes[index];
          return (
            <section
              className="mp-offer"
              key={code}
              aria-labelledby={"tier-" + code}
            >
              <div className="mp-offer-heading">
                <Image
                  src={"/catalog/menu/" + pictures[index] + ".png"}
                  width={56}
                  height={56}
                  unoptimized
                  alt=""
                />
                <h2 id={"tier-" + code}>{names[index]}</h2>
              </div>
              <div
                className="mp-offer-amount"
                aria-live="polite"
                aria-atomic="true"
              >
                <span className="sr-only">{names[index]} </span>
                <strong>{amount.toLocaleString("en-US")}</strong>
                <span>
                  {unit}
                  {selected ? perMonth : ""}
                </span>
                {selected > 0 && (
                  <small>
                    {selected}
                    {t("개월 총 ", " months, total ", " 个月共 ", "か月総額 ")}
                    {price(amount * selected)}
                  </small>
                )}
              </div>
              <ul>
                {included[index]?.map((line) => (
                  <li key={line}>
                    <Check size={17} aria-hidden />
                    {line}
                  </li>
                ))}
              </ul>
              <a
                href={contactLink(lang, {
                  plan: code,
                  months: installments ? period : undefined,
                })}
              >
                <span className="sr-only">{names[index]} </span>
                {n.contact}
                <ArrowRight size={17} aria-hidden />
              </a>
            </section>
          );
        })}
      </div>
      <div className="mp-shared-rate">
        <div>
          <strong>
            {t(
              "유지보수와 서버 비용",
              "Maintenance and hosting",
              "维护与服务器费用",
              "保守費とサーバー費",
            )}
          </strong>
          <p>
            {t(
              "유지보수는 1년 또는 3년 약정이에요. 부가세와 서버비는 별도예요.",
              "Added to the purchase price for 12 or 36 months. VAT and hosting are separate.",
              "按 1 年或 3 年签约，另加在购买费上。增值税及服务器费另计。",
              "1年または3年契約で購入費に加算されます。付加価値税とサーバー費は別途かかります。",
            )}
          </p>
        </div>
        {lang === "ko" && (
          <a href="#features">
            기능별 비교
            <ArrowDown size={16} aria-hidden />
          </a>
        )}
      </div>
      <CostEstimate lang={lang} months={period} term={setPeriod} />
    </>
  );
}
