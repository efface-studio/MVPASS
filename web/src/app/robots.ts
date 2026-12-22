import type { MetadataRoute } from "next";
import { origin } from "@/lib/publicSite";

export default function robots(): MetadataRoute.Robots {
  // Login and application pages must remain crawlable to expose their noindex.
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/v1/", "/healthz"] },
    sitemap: origin + "/sitemap.xml",
  };
}
