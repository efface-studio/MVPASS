import { expect, test } from "@playwright/test";

test("도입 문의는 연락처 두 가지와 상담 동의가 필요하며 실패 후 재시도해도 중복되지 않는다", async ({
  page,
}) => {
  const received: {
    request_id: string;
    email: string;
    phone: string;
    interests: string[];
    plan: string;
    months: number;
  }[] = [];
  await page.route("**/v1/inquiries", async (route) => {
    expect(route.request().method()).toBe("POST");
    received.push(route.request().postDataJSON());
    await route.fulfill(
      received.length === 1
        ? { status: 503, json: {} }
        : { status: 201, json: { receipt: "MP-ABCDEF123456" } },
    );
  });
  await page.goto("/home");
  await expect(page.locator(".mp-contact")).toHaveAttribute("href", "/contact");
  await page.locator(".mp-contact").click();
  await expect(page).toHaveURL(/\/contact$/);
  await page.goto("/contact?plan=standard&months=36&topic=rooms&topic=website&topic=unknown&email=ignored");
  const field = (name: string) => page.locator('#contact [name="' + name + '"]');
  await expect(field("plan")).toHaveValue("standard");
  await expect(field("months")).toHaveValue("36");
  await expect(field("email")).toHaveValue("");
  await expect(page.locator('[name="interests"]:checked')).toHaveCount(2);
  for (const key of ["email", "phone", "consent"]) await expect(field(key)).toHaveAttribute("required", "");
  await field("organization").fill("문화공간");
  const pick = async (label: string, value: string) => {
    await page.getByRole("button", { name: label, exact: true }).click();
    await page.getByRole("option", { name: value, exact: true }).click();
  };
  await expect(page.locator("#contact select")).toHaveCount(0);
  await expect(page.locator("#contact .pick-trigger").first()).toHaveCSS("display", "flex");
  await page.getByRole("button", { name: "도입 문의 보내기" }).click();
  await expect(page.getByRole("button", {name: "기관 유형"})).toBeFocused();
  await expect(page.locator("#contact [role=alert]")).toHaveText("선택해 주세요");
  await pick("기관 유형", "공공기관");
  await field("name").fill("안내 담당자");
  await pick("예상 이용 인원", "100~499명");
  await pick("도입 희망 시기", "아직 정하지 않았어요");
  await field("message").fill("장소 대관 규칙을 맞출 수 있는지 궁금합니다.");
  const send = page.getByRole("button", { name: "도입 문의 보내기" });
  await send.click();
  await expect(field("phone")).toBeFocused();
  await field("phone").fill("00000000000");
  await send.click();
  await expect(field("phone")).toBeFocused();
  await field("phone").fill("02-0000-0000");
  await field("email").fill("user@invalid");
  await send.click();
  await expect(field("email")).toBeFocused();
  await field("email").fill("sample@example.invalid");
  await send.click();
  expect(received).toHaveLength(0);
  await field("consent").check();
  await send.click();
  await expect(page.locator("#contact").getByRole("alert")).toContainText("접수 여부");
  await expect(field("email")).toHaveValue("sample@example.invalid");
  await send.click();
  await expect(page.getByText("MP-ABCDEF123456")).toBeVisible();
  expect(received).toHaveLength(2);
  expect(received[1]).toEqual(received[0]);
  expect(received[1]).toMatchObject({
    category: "public",
    scale: "100_499",
    timeline: "undecided",
    interests: ["rooms", "website"],
    email: "sample@example.invalid",
    plan: "standard",
    months: 36,
    consent: true,
  });
  expect(page.url()).not.toContain("sample");
  await expect(page.locator("#contact form")).toHaveCount(0);
});

test("네 언어와 작은 화면에서도 메일 앱을 열지 않고 도입 상담으로 이동한다", async ({ page }) => {
  for (const lang of ["", "/en", "/zh", "/ja"]) {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(lang + "/pricing");
    await expect(page.locator(".mp-mobile-contact")).toHaveAttribute("href", lang + "/contact");
    await expect(page.locator(".mp-footer nav a[href='" + lang + "/contact']")).toHaveCount(1);
    await page.goto(lang + "/contact?topic=face&topic=rooms");
    await expect(page.locator('[name="interests"]:checked')).toHaveCount(2);
    await expect(page.locator("link[rel=canonical]")).toHaveAttribute(
      "href",
      "https://mvpass.kr" + lang + "/contact",
    );
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 864 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    }
  }
});
