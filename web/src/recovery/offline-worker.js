// The build supplies only static, anonymous recovery markup. No browsing
// history, response cache, cookies or storage keys are needed for this page.
const { pages, styles, policy } = self.offlineNotice;
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate" || request.destination !== "document") return;

  const { origin, pathname } = new URL(request.url);
  if (origin !== self.location.origin || request.headers.has("RSC") ||
      request.headers.get("Accept")?.startsWith("application/json") ||
      /^\/(?:v1|_next|_recovery|fonts|catalog|product)(?:\/|$)/i.test(pathname) ||
      /\.[^/]+$/.test(pathname)) return;

  // HTTP errors and redirects are real responses. Only a rejected network
  // request can show the offline document, never a 401, 404 or 5xx response.
  event.respondWith(fetch(request).catch(() => {
    const locale = pathname.match(/^\/(en|ja|zh)(?:\/|$)/)?.[1] || "ko";
    return new Response(pages[locale].replace("/*OFFLINE_CSS*/", styles), {
      status: 503,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Language": locale,
        "Content-Security-Policy": policy,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
        "Referrer-Policy": "no-referrer",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      },
    });
  }));
});
