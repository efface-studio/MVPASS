import { randomInt, randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";

test("운영자만 상담 연락처를 읽고 접수번호로 조회한 후 종료한다", async ({ baseURL, request, page }) => {
  const login = process.env.FP_TEST_CONTROL_LOGIN;
  const password = process.env.FP_TEST_CONTROL_PASSWORD;
  if (
    !baseURL ||
    !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname) ||
    !login?.startsWith("browser-") ||
    !password
  ) {
    test.skip(true, "로컬 격리 DB와 운영자 테스트 계정 필요");
    return;
  }
  const id = randomUUID();
  const email = "qa-" + id + "@example.invalid";
  const phone = "010" + randomInt(10000000, 99999999);
  const result = await request.post("/v1/inquiries", {
    headers: { Origin: baseURL },
    maxRedirects: 0,
    data: {
      request_id: id,
      organization: "운영자 검증 시설 " + id.slice(-6),
      category: "youth",
      name: "문의 담당",
      email,
      phone,
      interests: ["face", "rooms", "events"],
      scale: "100_499",
      timeline: "soon",
      plan: "institution",
      months: 36,
      message: "예약 신청과 얼굴 등록 상담을 요청합니다.",
      language: "ko",
      consent: true,
    },
  });
  expect(result.status()).toBe(201);
  const payload: unknown = await result.json();
  expect(payload).toEqual({ receipt: expect.stringMatching(/^MP-[A-F0-9]{12}$/) });
  if (
    !payload ||
    typeof payload !== "object" ||
    !("receipt" in payload) ||
    typeof payload.receipt !== "string"
  )
    throw Error("접수번호 누락");
  const receipt = payload.receipt;
  expect((await request.get("/v1/platform/inquiries")).status()).toBe(401);
  await page.goto("/operator#inquiries");
  await page.getByLabel("운영자 아이디").fill(login);
  await page.getByLabel("비밀번호").fill(password);
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("로그인").click();
  const badge = page.locator(".rail a[href='#inquiries'] .menu-count");
  await expect(badge).toBeVisible();
  const initial = Number(await badge.textContent());
  const search = page.getByLabel("문의 접수번호");
  await search.fill(receipt);
  await search.press("Enter");
  const row = page.locator("button.inquiry-line").filter({ hasText: receipt });
  await expect(row).toBeVisible();
  await expect(page.locator("body")).not.toContainText(email);
  await expect(page.locator("body")).not.toContainText(phone);
  const dialog = page.getByRole("dialog");
  await row.click();
  await expect(dialog.getByText(email)).toHaveAttribute("href", "mailto:" + email);
  await expect(dialog.locator("a[href^='tel:']")).toHaveAttribute("href", "tel:" + phone);
  for (const width of [1440, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 780 });
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  }
  await btn("상담 시작").click();
  await expect(row).toContainText("상담 중");
  if (initial === 1) await expect(badge).toHaveCount(0);
  else await expect(badge).toHaveText(String(initial - 1));
  await row.click();
  await btn("상담 종료").click();
  await btn("취소").click();
  await expect(dialog).toContainText(email);
  await btn("상담 종료").click();
  await btn("삭제하고 종료").click();
  await expect(row).toContainText("접수 내용 삭제됨");
  await row.click();
  await expect(dialog).toContainText("상담이 끝나 접수 내용을 삭제했습니다.");
  await expect(dialog).not.toContainText(email);
  await expect(dialog.locator("a")).toHaveCount(0);
});
