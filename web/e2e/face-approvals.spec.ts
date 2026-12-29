import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test.use({ timezoneId: "America/Los_Angeles" });

test("기기 승인 날짜는 한국 기준으로 계산하고 저장 직전 변경된 대상은 갱신한다", async ({ page }) => {
  const csrf = randomUUID();
  const pending = {
    org_id: randomUUID(), organization: "테스트 교육관", site_id: randomUUID(), site: "본사",
    device_id: randomUUID(), device: "안내 데스크", login: "desk", slug: "test-center",
    moveface: true, app_version: "moveface-1.0-12", last_seen: null, status: "pending",
    revision: "a".repeat(64), expires: null, reason: null, can_stop: false,
  };
  const changed = { ...pending, app_version: "moveface-1.0-13", revision: "b".repeat(64) };
  let current = pending;
  let writes = 0;
  await page.route("**/v1/platform/me", route => route.fulfill({
    json: { login: "operator", csrf, expires_at: Math.floor(Date.now() / 1000) + 7200 },
  }));
  await page.route("**/v1/platform/face-approvals**", async route => {
    const request = route.request();
    if (request.method() === "GET") {
      return route.fulfill({ json: { today: "2028-02-29", latest: "2038-02-28", total: 1, items: [current] } });
    }
    expect(request.method()).toBe("PUT");
    expect(new URL(request.url()).pathname).toBe("/v1/platform/face-approvals/" + pending.org_id + "/" + pending.device_id);
    expect(request.headers()["x-csrf"]).toBe(csrf);
    expect(request.postDataJSON()).toEqual({
      action: "approve", site_id: pending.site_id, revision: pending.revision, valid_through: "2031-10-20",
    });
    writes++;
    current = changed;
    return route.fulfill({ status: 409, json: { detail: "기기 정보가 바뀌었습니다. 새로고침하세요." } });
  });
  await page.goto("/operator#approvals");
  await expect(page.getByText("test-center.desk")).toBeVisible();
  for (const width of [1360, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByRole("button", { name: "승인", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "기기 승인" });
  const until = modal.getByLabel("만료일 직접 지정");
  const days = modal.getByLabel("오늘부터 총 일수");
  await expect(until).toHaveValue("2028-03-29");
  await modal.getByRole("button", { name: "10년" }).click();
  await expect(until).toHaveValue("2038-02-28");
  await modal.getByRole("button", { name: "직접" }).click();
  await expect(days).toBeFocused();
  await days.fill("400");
  await expect(until).toHaveValue("2029-04-03");
  await until.fill("2031-10-20");
  await expect(modal).toContainText("2031-10-20 23:59까지");
  expect(await modal.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await modal.getByRole("button", { name: "승인하기" }).click();
  await expect(modal.getByRole("alert")).toHaveText(/새로고침/);
  await modal.getByRole("button", { name: "취소" }).click();
  await page.reload();
  await expect(page.getByText(/1\.0-13 · 출석 미기록/)).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/무브페이스|moveface-/i);
  expect(writes).toBe(1);
});

test("승인 중지는 날짜 변경 없이 확인한 기기에만 적용한다", async ({ page }) => {
  const item = {
    org_id: randomUUID(), site_id: randomUUID(), device_id: randomUUID(), organization: "교육관",
    site: "본관", device: "로비", login: "desk", slug: "test-center", moveface: true,
    revision: "c".repeat(64), expires: Date.parse("2030-01-01T00:00:00+09:00") / 1000,
    app_version: "moveface-1.0-12", reason: null, last_seen: null,
  };
  let stopped = false;
  await page.route("**/v1/platform/me", route => route.fulfill({
    json: { login: "operator", csrf: randomUUID(), expires_at: Math.floor(Date.now() / 1000) + 7200 },
  }));
  await page.route("**/v1/platform/face-approvals**", async route => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: {
        today: "2028-02-28", latest: "2038-02-28", total: 1,
        items: [{ ...item, can_stop: !stopped, status: stopped ? "stopped" : "active" }],
      } });
    }
    expect(route.request().postDataJSON()).toEqual({
      action: "stop", site_id: item.site_id, revision: item.revision,
    });
    stopped = true;
    return route.fulfill({ json: { action: "face.stopped" } });
  });
  await page.goto("/operator#approvals");
  await page.getByRole("button", { name: "중지", exact: true }).click();
  const modal = page.getByRole("dialog");
  await expect(modal.getByLabel("만료일 직접 지정")).toHaveCount(0);
  await modal.getByRole("button", { name: "중지하기" }).click();
  await expect(page.getByRole("button", { name: "재승인" })).toBeVisible();
  expect(stopped).toBe(true);
});

test("무브패스의 첫 승인에서 얼굴 출석 범위를 안내하고 지원되지 않는 기기는 차단한다", async ({ page }) => {
  const item = {
    org_id: randomUUID(), site_id: randomUUID(), device_id: randomUUID(), organization: "교육관",
    site: "본사", device: "정문", login: "main", slug: "center", moveface: false,
    app_version: "0.5.8", revision: "d".repeat(64), last_seen: null, reason: null, expires: null,
  };
  let approved = false;
  await page.route("**/v1/platform/me", route => route.fulfill({
    json: { login: "operator", csrf: randomUUID(), expires_at: Math.floor(Date.now() / 1000) + 7200 },
  }));
  await page.route("**/v1/platform/face-approvals**", async route => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: {
        today: "2028-02-28", latest: "2038-02-28", total: 2, items: [
          { ...item, can_stop: approved, status: approved ? "active" : "pending" },
          { ...item, device_id: randomUUID(), login: "old", app_version: "0.6.4",
            status: "unavailable", reason: "unsupported", can_stop: false },
        ],
      } });
    }
    expect(route.request().postDataJSON()).toEqual({
      action: "approve", site_id: item.site_id, revision: item.revision, valid_through: "2029-02-27",
    });
    approved = true;
    return route.fulfill({ json: { action: "face.approved" } });
  });
  await page.goto("/operator#approvals");
  const regular = page.getByRole("listitem").filter({ hasText: "center.main" });
  await expect(regular).toContainText("무브패스 0.5.8");
  const old = page.getByRole("listitem").filter({ hasText: "center.old" });
  await expect(old).toContainText("승인 불가");
  await expect(old.getByRole("button")).toHaveCount(0);
  await regular.getByRole("button", { name: "승인", exact: true }).click();
  const modal = page.getByRole("dialog");
  await expect(modal).toContainText("인증에 성공하면 출석이 기록됩니다.");
  await modal.getByRole("button", { name: "1년", exact: true }).click();
  await modal.getByRole("button", { name: "승인하기" }).click();
  await expect(regular.getByText("승인됨")).toBeVisible();
  await expect(page.getByText(/기기 동기화 후 관리자 메뉴/)).toBeVisible();
});

test("구버전과 카메라 미지원 iPad의 안내를 구분하고 호환 기기에만 승인 동작을 표시한다", async ({page}) => {
  const org = randomUUID();
  const site = randomUUID();
  const items = ["ipad_update", "ipad_camera", null].map((reason, i) => ({
    org_id:org, organization:"테스트 교육관", site_id:site, site:"안내 데스크", slug:"test-center",
    device_id:randomUUID(), device:"안내 "+(i+1), login:"ipad"+(i+1), platform:"ipados", moveface:false,
    app_version:"0.5.8", last_seen:null, status:reason?"unavailable":"pending", reason,
    revision:"a".repeat(64), expires:null, can_stop:false,
  }));
  await page.route("**/v1/platform/me", route => route.fulfill({
    json:{login:"operator", csrf:randomUUID(), expires_at:Math.floor(Date.now()/1000)+7200},
  }));
  await page.route("**/v1/platform/face-approvals**", route => route.fulfill({
    json:{today:"2028-02-29",latest:"2038-02-28",total:items.length,items},
  }));
  await page.goto("/operator#approvals");
  const rows=page.locator("li.approval-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("앱 업데이트 필요");
  await expect(rows.nth(1)).toContainText("카메라 미지원");
  await expect(rows.nth(1)).toContainText("TrueDepth");
  await expect(rows.nth(2)).toContainText("승인 대기");
  await expect(rows.getByRole("button",{name:"승인",exact:true})).toHaveCount(1);
  for (const width of [1360,820,390,320]) {
    await page.setViewportSize({width,height:720});
    await expect(rows.nth(2).getByRole("button",{name:"승인",exact:true})).toBeVisible();
    expect(await rows.evaluateAll(list=>list.every(row=>row.scrollWidth<=row.clientWidth+1 && row.textContent?.includes("iPadOS")))).toBe(true);
  }
});

test("일반 카메라는 이전 승인 방식과 동작 확인 시험 안내를 확인한 뒤에만 승인한다", async ({ page }) => {
  const item = {
    org_id: randomUUID(), site_id: randomUUID(), device_id: randomUUID(), organization: "교육관",
    site: "본사", device: "정문", login: "front", slug: "center", moveface: false, platform: "ipados",
    app_version: "0.5.8", revision: "e".repeat(64), last_seen: null, reason: null, expires: null,
    camera: "rgb_challenge_v1", approved_camera: "depth",
  };
  let writes = 0;
  await page.route("**/v1/platform/me", route => route.fulfill({
    json: { login: "operator", csrf: randomUUID(), expires_at: Math.floor(Date.now() / 1000) + 7200 },
  }));
  await page.route("**/v1/platform/face-approvals**", async route => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: {
        today: "2028-02-28", latest: "2038-02-28", total: 2, items: [
          { ...item, can_stop: true, approved_camera: writes ? item.camera : "depth", status: writes ? "active" : "changed" },
          { ...item, device_id: randomUUID(), login: "other", platform: "ios", camera: "unavailable",
            status: "unavailable", reason: "camera", can_stop: false },
        ],
      } });
    }
    expect(route.request().postDataJSON()).toEqual({
      action: "approve", site_id: item.site_id, revision: item.revision,
      camera: item.camera, valid_through: "2029-02-27",
    });
    writes++;
    return route.fulfill({ json: { action: "face.reapproved" } });
  });
  await page.goto("/operator#approvals");
  const row = page.getByRole("listitem").filter({ hasText: "center.front" });
  await expect(row).toContainText("일반 카메라 · 동작 확인 시험");
  const unavailable = page.getByRole("listitem").filter({ hasText: "center.other" });
  await expect(unavailable).toContainText("카메라 미지원");
  await expect(unavailable.getByRole("button")).toHaveCount(0);
  await row.getByRole("button", { name: "재승인", exact: true }).click();
  const modal = page.getByRole("dialog");
  await expect(modal).toContainText("이전 승인 방식 · TrueDepth");
  await expect(modal).toContainText("깊이를 측정하지 않아");
  const confirmation = modal.getByRole("checkbox", { name: /동작 확인 시험 방식/ });
  for (const width of [1360, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    expect(await modal.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await expect(confirmation).toBeVisible();
  }
  await modal.getByRole("button", { name: "1년", exact: true }).click();
  await modal.getByRole("button", { name: "승인하기" }).click();
  await expect(confirmation).toBeFocused();
  expect(writes).toBe(0);
  await confirmation.check();
  await modal.getByRole("button", { name: "승인하기" }).click();
  await expect(row.getByText("승인됨")).toBeVisible();
  expect(writes).toBe(1);
});

test("Android 시험 앱은 동작 확인만 승인하고 버전 변경 후에는 중지만 제공한다", async ({ page }) => {
  const tablet = {
    org_id: randomUUID(), site_id: randomUUID(), device_id: randomUUID(), organization: "교육관",
    site: "본사", device: "로비", login: "android", slug: "center", moveface: false, platform: "android",
    app_version: "0.6.5", revision: "e".repeat(64), last_seen: null, reason: null, expires: null,
    camera: "rgb_challenge_v1", status: "pending", can_stop: false,
  };
  let approved = false;
  await page.route("**/v1/platform/me", route => route.fulfill({
    json: { login: "operator", csrf: randomUUID(), expires_at: Math.floor(Date.now()/1000) + 7200 },
  }));
  await page.route("**/v1/platform/face-approvals**", async route => {
    if (route.request().method() === "GET") {
      const changed = { ...tablet, can_stop: true, app_version: "0.6.6", status: "unavailable", reason: "android_update" };
      return route.fulfill({ json: {
        today: "2028-02-28", latest: "2038-02-28", total: 1, items: [approved ? changed : tablet],
      } });
    }
    expect(route.request().postDataJSON()).toMatchObject({
      action: "approve", site_id: tablet.site_id, revision: tablet.revision, camera: tablet.camera,
    });
    approved = true;
    return route.fulfill({ json: { action: "face.approved" } });
  });
  await page.goto("/operator#approvals");
  const row = page.getByRole("listitem").filter({ hasText: "center.android" });
  await expect(row).toContainText("Android · 무브패스 0.6.5");
  await expect(row).toContainText("일반 카메라 · 동작 확인 시험");
  await page.setViewportSize({width: 320, height: 700});
  await row.getByRole("button",{name: "승인", exact: true}).click();
  const modal = page.getByRole("dialog");
  await expect(modal).toContainText("Android · 무브패스 0.6.5");
  await modal.getByRole("checkbox", { name: /동작 확인 시험 방식/ }).check();
  await modal.getByRole("button", { name: "승인하기" }).click();
  await expect(row).toContainText("시험 앱 확인 필요");
  await expect(row.getByRole("button", { name: "중지" })).toBeVisible();
  await expect(row.getByRole("button", { name: /승인/ })).toHaveCount(0);
  expect(await row.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
});
