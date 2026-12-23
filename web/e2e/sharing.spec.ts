import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";

test.use({javaScriptEnabled:false});

test("홈 링크를 공유할 때 원본 HTML로 로고와 슬로건을 제공한다", async ({page,request}) => {
  const title = "MVPASSㅣ두 손 가볍게. Just show up.";
  const image = "https://mvpass.kr/product/mvpass-share.png?v=10101f9e9b";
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
  expect(createHash("sha256").update(bytes).digest("hex").slice(0,10)).toBe(new URL(image).searchParams.get("v"));
  for (const path of ["/admin","/apply"]) {
    await page.goto(path);
    await expect(page).not.toHaveTitle(title);
    await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);
  }
});

test("모든 공개 화면에서 같은 가로 로고를 사용하고 앱 아이콘을 따로 제공한다", async ({page,request})=>{
  const mark="/mvpass.svg?v=644a32daea";
  for(const path of ["/","/guide","/pricing"]){
    await page.goto(path);
    const images=page.locator(".mp-wordmark img, .mp-footer-brand img");
    await expect(images).toHaveCount(2);
    for(const el of await images.all()) await expect(el).toHaveAttribute("src",mark);
  }
  const svg=await (await request.get(mark)).body();
  expect(createHash("sha256").update(svg).digest("hex").slice(0,10)).toEqual(mark.split("=")[1]);
  const icon=await (await request.get("/icon.svg")).text();
  expect(icon).toContain('viewBox="0 0 1024 1024"');
  expect(icon).toContain("#68f3ff");
  expect(icon).toContain('rx="272"');
});

test("운영자 화면은 둥근 Iris 아이콘과 보라색 가로 로고를 사용한다",async({page,request})=>{
  await page.goto("/operator");
  const src="/mvpass-operator.svg?v=f1b9e3dfab";
  const wordmark=await (await request.get(src)).text();
  expect(createHash("sha256").update(wordmark).digest("hex").slice(0,10)).toBe(src.split("=")[1]);
  expect(wordmark).toContain("#c29cff");
  expect(wordmark).not.toContain("#19f0d1");
  for(const path of ["/icon.svg","/favicon.ico","/apple-icon.png"]){
    const href=await page.locator(`head link[href^="${path}?brand=iris"]`).getAttribute("href");
    if(!href)throw new Error("운영자 아이콘 링크 누락 "+path);
    const linked=await request.get(href);
    expect(linked.headers()["content-type"]).toContain("image/");
    const operator=await request.get(path,{headers:{host:"admin.mvpass.kr"}});
    const tenant=await request.get(path,{headers:{host:"sjyc.mvpass.kr"}});
    expect(await linked.body()).toEqual(await operator.body());
    expect(await linked.body()).not.toEqual(await tenant.body());
    if(path==="/icon.svg"){
      expect(await linked.text()).toContain("#c29cff");
      expect(await linked.text()).toContain('rx="272"');
      expect(await tenant.text()).toContain("#68f3ff");
    }
  }
});
