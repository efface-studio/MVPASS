"use strict";

const assert = require("node:assert/strict");
const { statSync } = require("node:fs");
const { createRequire } = require("node:module");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const fromWeb = createRequire(join(__dirname, "../../web/package.json"));
const { chromium, webkit } = fromWeb("@playwright/test");
const folder = resolve(process.argv[2]);
const url = pathToFileURL(join(folder, "index.html")).href;

async function inspect(browser, width) {
  const page = await browser.newPage({ offline: true, viewport: { width, height: 850 } });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("request", request => {
    if (!request.url().startsWith("file:")) errors.push(request.url());
  });
  const press = (name, value) => page.locator("#" + name + " [data-value='" + value + "']").click();
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.locator("#results").isVisible());
  assert.ok(await page.locator("#unavailable").isHidden());

  for (const target of await page.locator("[src],[href]").evaluateAll(elements =>
    elements.map(node => node.getAttribute("src") || node.getAttribute("href")))) {
    if (!target || target.startsWith("#")) continue;
    assert.ok(statSync(join(folder, target.split("#")[0])).size, target);
  }
  const data = await page.evaluate(() => window.comparisonData);
  for (const {engine, version, panels} of data.candidates) {
    await press("platform", engine);
    await press("candidate", version);
    const blocked = [...data.safety, ...data.dynamic].some(x =>
      x.engine === engine && x.version === version && x.blocked);
    assert.equal(await page.locator("#release").textContent(), blocked ? "배포 불가" : "배포 보류");
    for (const trial of panels) {
      await press("sample", trial.study);
      const cells = page.locator("#rates button");
      assert.equal(await page.locator("#rates tbody tr").count(), 6);
      assert.equal(await cells.count(), trial.study === "core" ? 18 : 24);
      assert.equal(await page.locator("#threshold").textContent(),
        "95% 이상 " + trial.passed + " / " + trial.matrix.length + "칸");
      const text = await page.locator("#rates button small").allTextContents();
      trial.matrix.forEach((x, i) => assert.equal(
        text[i], x.after_correct + " / " + x.after_total + (x.after_meets_95 ? "" : " 미달")
      ));
      await cells.last().focus();
      await page.keyboard.press("Enter");
      if (width <= 740) {
        const sheet = page.locator("#sheet");
        await sheet.waitFor({state:"visible"});
        await page.keyboard.press("Escape");
        await sheet.waitFor({state:"hidden"});
        await cells.first().click();
        await page.locator("#dismiss").click();
        await sheet.waitFor({state:"hidden"});
      }
      assert.equal(await page.locator("#rates [aria-pressed=true]").count(), 1);
      await page.locator("#inline-detail #detail").waitFor({state:"visible"});
      await page.evaluate(() => document.querySelectorAll("details").forEach(x => {x.open = true;}));
      const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth > innerWidth ||
        Array.from(document.querySelectorAll("div.scroll")).some(n => n.scrollWidth > n.clientWidth)
      );
      assert.ok(!overflow, "overflow at " + width + "px on " + trial.study);
    }
  }
  assert.deepEqual(errors, []);
  await page.close();
}

async function main() {
  const name = process.argv[3] || "chromium";
  const engine = {chromium, webkit}[name];
  assert.ok(engine, "use chromium or webkit");
  const browser = await engine.launch({executablePath: process.argv[4]});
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
