// Offline only. Serve local modules to an isolated Playwright page without a dev server.
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";

const base = dirname(fileURLToPath(import.meta.url));
const web = join(base, "../../../web");
const { chromium } = createRequire(join(web, "package.json"))("@playwright/test");
const assets = join(web, "public");
const three = join(dirname(createRequire(import.meta.url).resolve("three")), "..");
const [folder, cut, width, ...samples] = process.argv.slice(2);
const registration = cut === "enroll" || cut === "finish";
const lastFrame = cut === "hardware" ? 450 : cut === "finish" ? 89 : cut === "enroll" ? 149 : 600;
const directory = registration
  ? join(base, "../enroll")
  : cut === "hardware"
    ? join(base, "../hardware")
    : base;
if (
  !folder ||
  !["portrait", "wide", "classic", "hardware", "enroll", "finish"].includes(cut) ||
  !Number.isInteger(+width) ||
  +width <= 0 ||
  samples.some((n) => !Number.isInteger(+n) || +n < 0 || +n > lastFrame)
) {
  throw Error("render.mjs <output directory> <wide|classic|portrait|hardware|enroll|finish> <width> [frame numbers]");
}
const out = resolve(folder);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.on("pageerror", console.error);
  page.on("console", (message) => {
    if (message.type() === "error") console.error(message.text());
  });
  await page.route("**/*", (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== "https://studio.invalid") return route.abort();
    if (pathname === "/")
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: '<!doctype html><script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script><script type="module" src="/scene.mjs"></script>',
      });
    if (registration && pathname === "/opening.png") return route.fulfill({ path: join(out, "opening.png") });
    // The two shoots share the camera plane, hand and app captures.
    if (pathname.startsWith("/studio/")) return route.fulfill({ path: join(base, "..", pathname.slice(8)) });
    const path = pathname.startsWith("/three/")
      ? join(three, pathname.slice(7))
      : /^\/(fonts\/|product\/|mvpass\.svg)/.test(pathname)
        ? join(assets, pathname)
        : join(directory, pathname);
    return route.fulfill({ path });
  });
  await page.goto("https://studio.invalid/?" + cut + "#" + width);
  await page.waitForFunction(() => typeof window.draw === "function");
  const frames = samples.length ? samples.map(Number) : Array.from({ length: lastFrame + 1 }, (_, n) => n);
  for (const index of frames) {
    const jpeg = await page.evaluate((n) => window.draw(n / 30), index);
    writeFileSync(join(out, String(index).padStart(3, "0") + ".jpg"), Buffer.from(jpeg, "base64"));
    if (index % 100 === 0) console.log(cut, index);
  }
} finally {
  await browser.close();
}
