import { headers } from "next/headers";
import type { Metadata } from "next";
import { isLanguage } from "@/lib/publicLocale";
import { brand, origin } from "@/lib/publicSite";
import "./globals.css";

export const metadata: Metadata = {
  applicationName: brand,
  metadataBase: new URL(origin),
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const requestHeaders = await headers();
  const lang = requestHeaders.get("x-mp-lang") ?? "";
  return <html lang={isLanguage(lang) ? lang : "ko"}>
    <body>
      {children}
      <script async nonce={requestHeaders.get("x-nonce") ?? undefined} src="/offline-init.js" />
    </body>
  </html>;
}
