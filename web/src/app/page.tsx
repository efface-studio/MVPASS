import type { Metadata } from "next";
import { publicMetadata } from "@/lib/publicSite";

export { default } from "./home/page";

// Only the public root can prove ownership. Use the initial head, even without JavaScript.
const naver = process.env.FP_NAVER_SITE_VERIFICATION?.trim() ?? "";
const google = process.env.FP_GOOGLE_SITE_VERIFICATION?.trim() ?? "";
const bing = process.env.FP_BING_SITE_VERIFICATION?.trim() ?? "";

export const metadata: Metadata = {
  ...publicMetadata("home"),
  verification: {
    google: /^[a-zA-Z0-9_-]{20,128}$/.test(google) ? google : undefined,
    other: {
      ...(/^[a-f0-9]{40}$/.test(naver) ? { "naver-site-verification": naver } : {}),
      ...(/^[A-F0-9]{32}$/.test(bing) ? { "msvalidate.01": bing } : {}),
    },
  },
};
