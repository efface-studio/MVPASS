import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  retries: 0,
  timeout: 30_000,
  reporter: "line",
  webServer: {
    command: "npm run dev -- -H 127.0.0.1 -p 3412",
    url: "http://127.0.0.1:3412/home",
    reuseExistingServer: false,
    timeout: 100_000,
    env: { FP_API_ORIGIN: "http://127.0.0.1:8312", FP_DEMO: "0", NEXT_TELEMETRY_DISABLED:"1" },
  },
  use: {
    baseURL: "http://127.0.0.1:3412",
    viewport: {width: 1360, height: 860},
    locale:"ko-KR",
    timezoneId:"Asia/Seoul",
    screenshot: "off",
    trace: "off",
    // In WebKit an active worker can bypass Playwright's network fixtures.
    // The offline and real operator suites explicitly exercise the worker.
    serviceWorkers: process.env.PLAYWRIGHT_ENGINE === "webkit" ? "block" : "allow",
    browserName: process.env.PLAYWRIGHT_ENGINE === "webkit" ? "webkit" : "chromium",
    channel: process.env.PLAYWRIGHT_CHANNEL,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_BINARY },
  },
});
