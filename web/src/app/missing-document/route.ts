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
  // Localized paths pass through the proxy's strict-dynamic policy even
  // when rewritten to this static 404. Attach its request-specific nonce.
  const nonce = request.headers.get("x-nonce");
  const html = nonce && /^[A-Za-z0-9+/]{48}$/.test(nonce)
    ? file.replace("<script async ", '<script async nonce="' + nonce + '" ')
    : file;
  return new Response(html, {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      "X-Robots-Tag": "noindex, nofollow, nosnippet",
      "Content-Security-Policy": "default-src 'none'; worker-src 'self'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}
