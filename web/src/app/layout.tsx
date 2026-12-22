import type { Metadata } from "next";
import { brand, origin } from "@/lib/publicSite";
import "./globals.css";

export const metadata: Metadata = {
  applicationName: brand,
  metadataBase: new URL(origin),
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko"><body>{children}</body></html>;
}
