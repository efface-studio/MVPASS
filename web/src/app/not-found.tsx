import { headers } from "next/headers";
import { isLanguage } from "@/lib/publicLocale";
import { Recovery } from "@/recovery/Recovery";
import "@/recovery/screen.css";

export const metadata = {
  title: "404 · MVPASS",
  robots: { index: false, follow: false },
};

export default async function NotFound() {
  const lang = (await headers()).get("x-mp-lang") ?? "";
  return <Recovery code={404} lang={isLanguage(lang) ? lang : "ko"}/>;
}
