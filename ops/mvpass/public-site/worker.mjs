import pages from "./build/pages.json";
import errors from "./build/errors.json";

const hosts = new Set(["mvpass.kr", "www.mvpass.kr"]);
const safety = {
  "X-MovePass-Source": "cloudflare",
  "Strict-Transport-Security": "max-age=86400",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function documentResponse(request, page, live) {
  const nonce = btoa(crypto.randomUUID());
  const fill = text => text.replaceAll("__MVPASS_REQUEST_NONCE__", nonce);
  const windows = /Windows NT/i.test(request.headers.get("User-Agent") || "");
  const html = windows && page.windows ? page.windows : page.html;
  // Keep the edge from rewriting the nonce-bearing document. Compress only
  // after substitution and only when the original client accepts gzip.
  const encodings = request.cf?.clientAcceptEncoding ?? "";
  const gzip = encodings.split(",").some(entry => {
    const [name, quality] = entry.trim().toLowerCase().split(/\s*;\s*q=/);
    return name === "gzip" && (quality === undefined || Number(quality) > 0);
  });
  let body = null;
  if (request.method !== "HEAD") {
    const text = fill(html);
    body = gzip ? new Blob([text]).stream().pipeThrough(new CompressionStream("gzip")) : text;
  }
  return new Response(body, {
    encodeBody: "manual",
    headers: {
      ...safety,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      "Content-Security-Policy": fill(page.policy),
      Vary: "Accept-Encoding",
      ...(page.preload && {Link: page.preload}),
      ...(gzip && {"Content-Encoding": "gzip"}),
      ...(!live && {"X-Robots-Tag": "noindex, nofollow"}),
    },
  });
}

function errorDocument(request, path, status, retryAfter) {
  const lang = path.match(/^\/(en|zh|ja)(?:\/|$)/)?.[1] || "ko";
  const body = errors[lang + "-" + status] ?? errors["ko-" + status] ?? errors[lang + "-500"];
  return new Response(request.method === "HEAD" ? null : body, {
    status,
    headers: {
      ...safety,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      "Content-Security-Policy": "default-src 'none'; worker-src 'self'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "X-Robots-Tag": "noindex, nofollow, nosnippet",
      ...(retryAfter && {"Retry-After": retryAfter}),
    },
  });
}

function isDocument(request, path) {
  return !/^\/(?:v1|_next|_recovery|fonts|catalog|product)(?:\/|$)/.test(path)
    && !/\.(?:css|js|mjs|json|txt|xml|svg|ico|png|webp|jpg|jpeg|gif|woff2?|map|pdf|zip|apk|ipa|exe|mp4|webm)$/i.test(path)
    && request.headers.get("RSC") !== "1" && !request.headers.get("Accept")?.startsWith("application/json");
}

// The product images are already compressed WebP files. Never fetch arbitrary URLs.
async function image(request, url, assets) {
  const source = url.searchParams.get("url") || "";
  const match = /^(\/product\/[a-zA-Z0-9_-]+\.webp)(?:\?v=[a-zA-Z0-9_-]+)?$/.exec(source);
  if (!match) return new Response(null, {status: 400});
  const file = await assets.fetch(new URL(match[1], url.origin).href);
  if (!file.ok) return new Response(null, {status: 404});
  return new Response(request.method === "HEAD" ? null : file.body, {
    headers: {...safety, "Content-Type": "image/webp", "Cache-Control": "public, max-age=86400"},
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const live = hosts.has(url.hostname);
    if (url.protocol === "http:" && live) {
      url.protocol = "https:";
      return Response.redirect(url.href, 308);
    }
    const path = url.pathname;
    const read = request.method === "GET" || request.method === "HEAD";
    if (read && Object.hasOwn(pages, path)) {
      try {
        return documentResponse(request, pages[path], live);
      } catch {
        return errorDocument(request, path, 500);
      }
    }
    if (read && path.endsWith("/") && Object.hasOwn(pages, path.slice(0, -1))) {
      url.pathname = path.slice(0, -1);
      return Response.redirect(url.href, 308);
    }
    if (read && path === "/_next/image") return image(request, url, env.ASSETS);

    // Only the existing dynamic endpoints and future hashed chunks may use the tunnel.
    // Preview deployments never contact an origin.
    if (live && (/^\/(admin|apply|v1)(\/|$)/.test(path)
        || path.startsWith("/_next/static/") || /^\/[0-9a-f]{32}\.txt$/.test(path))) {
      if (!read || !isDocument(request, path)) return fetch(request);
      try {
        const response = await fetch(request);
        if (response.status < 500 || response.headers.has("cf-mitigated") || response.headers.has("X-MovePass-Recovery")) {
          return response;
        }
        return errorDocument(request, path, response.status, response.headers.get("Retry-After"));
      } catch {
        return errorDocument(request, path, 502);
      }
    }
    if (read && isDocument(request, path)) return errorDocument(request, path, 404);
    return new Response(null, {status: 404, headers: safety});
  },
};
