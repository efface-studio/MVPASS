export const plans = [
  { name: "베이직", summary: "QR 출석과 행사 신청", purchase: 3500000, split12: 299000, split36: 105000 },
  { name: "스탠다드", summary: "예약·대관·대여 통합 관리", purchase: 7000000, split12: 598000, split36: 210000 },
  { name: "기관·단체·센터", summary: "얼굴 등록과 출석·예약 인증", purchase: 10000000, split12: 855000, split36: 300000 },
] as const;
export const monthlyCare = 100000;
export const websiteFees = { 12: 175000, 36: 150000 } as const;

import { words, type Language } from "@/lib/publicLocale";

export function planNames(lang:Language) {
  const t=words(lang);
  return [
    t(plans[0].name,"Basic","基础版","ベーシック"),
    t(plans[1].name,"Standard","标准版","スタンダード"),
    t(plans[2].name,"Institution","机构版","団体・施設"),
  ] as const;
}
