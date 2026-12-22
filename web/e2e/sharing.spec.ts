import { expect, test } from "@playwright/test";

test.use({javaScriptEnabled:false});

test("홈 링크를 공유할 때 원본 HTML로 로고와 슬로건을 제공한다", async ({page,request}) => {
  const title = "MVPASSㅣ두 손 가볍게. Just show up.";
  const image = "https://mvpass.kr/product/mvpass-share.png?v=7e47609f5b";
  for (const path of ["/","/home","/?share=1"]) {
    await page.goto(path);
    await expect(page).toHaveTitle(/무브패스.*MVPASS/);
    for (const name of ["property='og:title'","name='twitter:title'"]) {
      await expect(page.locator("head meta["+name+"]")).toHaveAttribute("content",title);
    }
    for (const name of ["property='og:image'","name='twitter:image'"]) {
      await expect(page.locator("head meta["+name+"]")).toHaveAttribute("content",image);
    }
    await expect(page.locator("meta[property='og:url']")).toHaveAttribute("content", /^https:\/\/mvpass\.kr\/?$/);
  }
  const logo = await request.get(new URL(image).pathname+new URL(image).search);
  expect(logo.status()).toBe(200);
  expect(logo.headers()["content-type"]).toBe("image/png");
  const bytes = await logo.body();
  expect([bytes.readUInt32BE(16),bytes.readUInt32BE(20)]).toEqual([1200,630]);
  for (const path of ["/admin","/apply"]) {
    await page.goto(path);
    await expect(page).not.toHaveTitle(title);
    await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);
  }
});
