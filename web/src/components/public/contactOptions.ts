import { words, type Language } from "@/lib/publicLocale";
import type { Topic } from "../home/contactLink";

export function contactOptions(lang: Language) {
  const t = words(lang);
  const undecided = t("아직 정하지 않았어요", "Not sure yet", "尚未确定", "未定");
  return {
    category: {
      youth: t("청소년 시설", "Youth center", "青少年中心", "青少年施設"),
      public: t("공공기관", "Public organization", "公共机构", "公共機関"),
      education: t("교육기관", "Education", "教育机构", "教育機関"),
      company: t("기업", "Business", "企业", "企業"),
      nonprofit: t("비영리단체", "Nonprofit", "非营利组织", "非営利団体"),
      other: t("기타", "Other", "其他", "その他"),
    },
    scale: {
      under100: t("100명 미만", "Under 100", "100 人以下（不含 100 人）", "100人未満"),
      "100_499": t("100~499명", "100–499", "100–499 人", "100～499人"),
      "500_999": t("500~999명", "500–999", "500–999 人", "500～999人"),
      "1000_plus": t("1,000명 이상", "1,000 or more", "1,000 人及以上", "1,000人以上"),
      undecided,
    },
    timeline: {
      soon: t("한 달 이내", "Within a month", "1 个月内", "1か月以内"),
      quarter: t("3개월 이내", "Within 3 months", "3 个月内", "3か月以内"),
      half: t("6개월 이내", "Within 6 months", "6 个月内", "6か月以内"),
      later: t("6개월 이후", "After 6 months", "6 个月后", "6か月以降"),
      undecided,
    },
    topics: {
      attendance: t("QR·회원 출석", "QR & member check-in", "扫码和会员签到", "QR・会員受付"),
      face: t("얼굴 인증", "Face verification", "人脸识别", "顔認証"),
      events: t("행사 신청", "Events", "活动报名", "イベント"),
      rooms: t("장소 대관", "Rooms", "场地预订", "施設予約"),
      rentals: t("물품 대여", "Equipment", "物品借用", "備品貸出"),
      booking: t("서비스 예약", "Bookings", "服务预约", "サービス予約"),
      sites: t("여러 지점 관리", "Multiple locations", "多网点管理", "複数拠点"),
      visits: t("입퇴장·단체 접수", "Visits & groups", "出入和团体登记", "入退館・団体"),
      waitlist: t("행사 대기 순번", "Waitlists", "候补名单", "キャンセル待ち"),
      reports: t("보고서·제출 양식", "Reports & forms", "报表和表单", "報告書・帳票"),
      clubs: t("동아리", "Clubs", "社团", "クラブ"),
      website: t("기관 홈페이지", "Website", "机构网站", "施設サイト"),
      custom: t("맞춤 기능", "Custom features", "定制功能", "機能の追加"),
      consultation: t("도입 상담", "General advice", "引进咨询", "導入相談"),
    } satisfies Record<Topic, string>,
  };
}
