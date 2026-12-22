import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MovePass | 얼굴인식 출석·예약 관리",
  description: "무브패스 키오스크에서 얼굴로 출석과 예약 이용을 확인하고, 관리자 화면에서 여러 지점의 기록과 기기 상태를 확인하세요.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko"><body>{children}</body></html>;
}
