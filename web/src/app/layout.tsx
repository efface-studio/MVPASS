import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MovePass | 출석·예약과 대관·행사·대여 관리",
  description: "무브패스에서 얼굴인식과 QR로 출석하고 장소 대관, 행사 참가, 물품 대여를 신청하세요. 관리자는 여러 지점의 신청과 이용 기록을 한곳에서 확인할 수 있습니다.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko"><body>{children}</body></html>;
}
