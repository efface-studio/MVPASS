import { NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const landing = /^\/(?:home|en|zh|ja)?$/.test(request.nextUrl.pathname) && process.env.FP_ADMIN_ROOT !== "1";
  const policy = [
    ...(landing ? ["media-src 'self' blob:"] : []),
    "default-src 'self'",
    "worker-src 'self'",
    "script-src 'self' 'nonce-" + nonce + "' 'strict-dynamic'" + (dev ? " 'unsafe-eval'" : ""),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'" + (dev ? " ws: wss:" : ""),
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  headers.set("x-nonce", nonce);
  // Existing dedicated console installations retain their root URL and hash links.
  const { pathname } = request.nextUrl;
  headers.set("x-mp-lang", pathname.match(/^\/(en|zh|ja)(?:\/|$)/)?.[1] ?? "ko");
  const adminRoot = pathname === "/" && process.env.FP_ADMIN_ROOT === "1";
  const options = { request: { headers } };
  const response = adminRoot
    ? NextResponse.rewrite(new URL("/admin", request.url), options)
    : NextResponse.next(options);
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = { matcher: ["/policies/:path*", "/en/:path*", "/zh/:path*", "/ja/:path*", "/", "/home", "/guide", "/guide/:topic", "/pricing", "/contact", "/admin", "/operator", "/member", "/apply", "/install"] };
