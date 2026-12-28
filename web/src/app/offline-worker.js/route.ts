import { readFile } from "node:fs/promises";

export async function GET() {
  const worker = await readFile(process.cwd() + "/.next/recovery/offline-worker.js", "utf8");
  return new Response(worker, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "Content-Security-Policy": "default-src 'none'; connect-src 'self'",
      "X-Robots-Tag": "noindex",
    },
  });
}
