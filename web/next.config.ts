import type { NextConfig } from "next";

const config: NextConfig = {
  ...(process.env.FP_EDGE_PROXY === "1" ? { output: "standalone" } : {}),
  poweredByHeader: false,
  devIndicators: false,
  images: {
    localPatterns: [
      { pathname: "**", search: "" },
      { pathname: "/product/*.webp", search: "?v=52v" },
    ],
  },
  async rewrites() {
    // OrbStack routes allowed API paths at the gateway. Never fall back to a local API there.
    if (process.env.FP_EDGE_PROXY === "1") return [];
    const api = process.env.FP_API_ORIGIN ?? "http://127.0.0.1:8310";
    return [{ source: "/v1/:path*", destination: api + "/v1/:path*" }];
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
