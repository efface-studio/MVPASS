"use strict";

// Use the same Playwright dependency as the web project. No local HTTP server.
const assert = require("node:assert/strict");
const { realpathSync, statSync } = require("node:fs");
const { createRequire } = require("node:module");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const fromWeb = createRequire(join(__dirname, "../../web/package.json"));
const { chromium, webkit } = fromWeb("@playwright/test");

const dir = realpathSync(join(__dirname, "../../.local/heads/deliver"));
const url = pathToFileURL(join(dir, "index.html")).href;

async function inspect(browser, width) {
  const page = await browser.newPage({ offline: true, viewport: { width, height: 850 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (!request.url().startsWith("file:")) errors.push(request.url());
  });
  page.on("response", response => {
    if (response.status() >= 400) errors.push(response.url());
  });
  const select = (name, value) => page.locator(`#${name} [data-value="${value}"]`).click();
  const portrait = page.locator("#model");
  const imageWidth = () => portrait.evaluate(async img => {
    await img.decode();
    return img.naturalWidth;
  });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await fits(), "horizontal overflow");
  assert.equal(await page.locator("#models button").count(), 12);
  assert.equal(await page.locator("#camera-table tbody tr").count(), 6);
  assert.equal(await imageWidth(), 1176);
  for (const target of await page.locator("[src],[href]").evaluateAll(elements =>
    elements.map(node => node.getAttribute("src") || node.getAttribute("href")))) {
    if (!target || target.startsWith("#") || target.startsWith("https://")) continue;
    assert.ok(statSync(join(dir, target)).size, target);
  }

  await select("models", "A");
  assert.equal(await page.locator("#model-file").getAttribute("href"), "models/A.glb");
  const box = await page.locator("#view").boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y);
  await page.mouse.up();
  assert.notEqual(await page.locator("#angle").innerText(), "0°");
  await page.locator("#reset").click();
  assert.equal(await page.locator("#angle").innerText(), "0°");
  await page.locator("#yaw").press("ArrowLeft");
  assert.equal(await page.locator("#angle").innerText(), "-3°");
  await select("pose", "right");
  assert.equal(await page.locator("#angle").innerText(), "30°");
  await select("preview", "input");
  assert.equal(await imageWidth(), 1920);
  await select("size", "hd");
  await select("range", "2000");
  assert.equal(await imageWidth(), 1280);
  assert.equal(await page.locator("#model-file").getAttribute("href"), await portrait.getAttribute("src"));
  await page.locator("#detail").click();
  assert.equal(await page.locator("#frame-table tbody tr").count(), 3);
  assert.equal(await page.locator("#original").getAttribute("src"), await portrait.getAttribute("src"));
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("dialog").isHidden());
  await select("engine", "an");
  assert.ok(await page.locator("#pairs").isHidden());
  assert.equal(await page.locator("#rgb tbody tr").count(), 2);
  await select("cohort", "unseen");
  await select("summary-size", "fhd");
  const cells = page.locator("#matrix button");
  assert.equal(await cells.count(), 20);
  await cells.last().click();
  assert.equal(await page.locator("#pose [aria-pressed=true]").getAttribute("data-value"), "down");
  assert.equal(await page.locator("#size [aria-pressed=true]").getAttribute("data-value"), "fhd");
  await select("engine", "ap");
  assert.ok(await page.locator("#pairs").isVisible());
  await select("record", "1000");
  assert.equal(await page.locator("#enrollment tbody tr").count(), 8);
  await page.locator("summary").click();
  assert.equal(await page.locator("#stress tbody tr").count(), 12);
  assert.ok(await fits(), "horizontal overflow after navigation");
  assert.deepEqual(errors, []);
  await page.close();
}

async function main() {
  const name = process.argv[2] || "chromium";
  const engine = { chromium, webkit }[name];
  assert.ok(engine, "use chromium or webkit");
  const browser = await engine.launch({ executablePath: process.argv[3] });
  try {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await inspect(browser, width);
      console.log(name, width, "OK");
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
