import { readFile } from "node:fs/promises";
import { isLanguage } from "@/lib/publicLocale";

export async function GET(request: Request) {
  if (request.headers.get("RSC") === "1" || request.headers.get("Accept")?.startsWith("application/json")) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const lang = request.headers.get("x-mp-lang") ?? "";
  // Only a known locale can select a file. Never use request path or query data.
  const locale = isLanguage(lang) ? lang : "ko";
  const file = await readFile(process.cwd() + "/.next/recovery/" + locale + "-404.html", "utf8");
  return new Response(file, {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      "X-Robots-Tag": "noindex, nofollow, nosnippet",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}
