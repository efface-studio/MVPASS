import type { NextConfig } from "next";
import { policyKeys } from "./src/lib/policies";
import { languages } from "./src/lib/publicLocale";
import { handbooks } from "./src/lib/publicSite";

const config: NextConfig = {
  ...(process.env.FP_EDGE_PROXY === "1" ? { output: "standalone" } : {}),
  poweredByHeader: false,
  devIndicators: false,
  images: {
    localPatterns: [
      { pathname: "**", search: "" },
      { pathname: "/product/*.webp", search: "?v=52v" },
      { pathname: "/product/*.webp", search: "?v=174" },
    ],
  },
  async rewrites() {
    // Keep the same three public paths through the gateway, including implicit favicon requests.
    const beforeFiles = ["/favicon.ico", "/icon.svg", "/apple-icon.png"].flatMap(source => {
      const destination = "/iris" + source;
      return [
        { source, destination, has: [{ type: "host" as const, value: "admin\\.mvpass\\.kr" }] },
        { source, destination, has: [{ type: "query" as const, key: "brand", value: "iris" }] },
      ];
    });
    const api = process.env.FP_API_ORIGIN ?? "http://127.0.0.1:8310";
    // OrbStack routes allowed API paths at the gateway. Never fall back to a local API there.
    const afterFiles = process.env.FP_EDGE_PROXY === "1" ? [] : [{ source: "/v1/:path*", destination: api + "/v1/:path*" }];
    // Fixed pages and files take precedence. Resolve unknown paths before the
    // catch-all locale page throws a client-only fallback during streaming.
    const locales = Object.keys(languages).filter(key => key !== "ko").join("|");
    const policies = "policies(?:/(?:" + policyKeys.join("|") + "))?";
    const topic = "guide/(?:" + Object.keys(handbooks).join("|") + ")";
    const translated = "(?:" + locales + ")(?:/(?:guide|contact|pricing|" + policies + "|" + topic + "))?";
    const documents = [policies, topic, translated].join("|");
    afterFiles.push({
      source: "/:missing((?!(?:v1|_next|fonts|product|catalog)(?:/|$)|.*\\.[^/]+$|(?:" + documents + ")/?$).+)",
      destination: "/missing-document",
    });
    return { beforeFiles, afterFiles, fallback: [] };
  },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ] }];
  },
};
export default config;
