import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FacePass · 출석과 예약",
  description: "사업장별 출석, 예약과 키오스크를 관리합니다.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko"><body>{children}</body></html>;
}
