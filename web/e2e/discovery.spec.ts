import { expect, test } from "@playwright/test";

test.use({javaScriptEnabled:false});

const topics = ["/guide/qr-attendance", "/guide/entry-exit", "/guide/youth-center", "/guide/reports"];
const paths = ["/", "/guide", "/pricing", ...topics];

test("공개 페이지 원문에 대표 주소와 일치하는 서비스 정보가 한 번씩 들어간다", async ({page}) => {
  const titles = new Set<string>();
  for (const path of [...paths, "/home"]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    const canonical = "https://mvpass.kr" + (path === "/home" ? "/" : path);
    await expect(page.locator("head link[rel='canonical']")).toHaveJSProperty("href",canonical);
    const social = await page.locator("head meta[property='og:url']").getAttribute("content");
    expect(new URL(social!).href).toBe(canonical);
    await expect(page.locator("head meta[name=robots]")).toHaveAttribute("content",/^index, follow/);
    for (const [provider, value] of [
      ["naver-site-verification", process.env.FP_NAVER_SITE_VERIFICATION?.trim().match(/^[a-f0-9]{40}$/)?.[0]],
      ["msvalidate.01", process.env.FP_BING_SITE_VERIFICATION?.trim().match(/^[A-F0-9]{32}$/)?.[0]],
      ["google-site-verification", process.env.FP_GOOGLE_SITE_VERIFICATION?.trim().match(/^[a-zA-Z0-9_-]{20,128}$/)?.[0]],
    ]) {
      const tag = page.locator(`meta[name="${provider}"]`);
      if (value && path === "/") {
        await expect(tag).toHaveCount(1);
        await expect(page.locator("head").locator(tag)).toHaveAttribute("content",value);
      } else await expect(tag).toHaveCount(0);
    }
    const json = page.locator("script[type='application/ld+json']");
    await expect(json).toHaveCount(1);
    const nonce = await json.evaluate(element => (element as HTMLScriptElement).nonce);
    expect(nonce).toBeTruthy();
    expect(response?.headers()["content-security-policy"]).toContain("'nonce-" + nonce + "'");
    const graph = JSON.parse(await json.innerText())["@graph"];
    expect(graph).toEqual(expect.arrayContaining([
      expect.objectContaining({"@type":"WebSite",name:"MVPASS",url:"https://mvpass.kr/"}),
      expect.objectContaining({"@type":"Service",name:"MVPASS"}),
      expect.objectContaining({"@type":"Organization",name:"이페이스",member:{"@id":"https://mvpass.kr/guide#representative"}}),
      expect.objectContaining({"@type":"Person",name:"서지완",jobTitle:"대표자",worksFor:{"@id":"https://mvpass.kr/#organization"}}),
    ]));
    const info = graph.find((item:Record<string,string>)=>item["@type"]==="WebPage");
    expect(info.url).toBe(canonical);
    expect(info.name).toBe(await page.title());
    expect(info.description).toBe(await page.locator("head meta[name=description]").getAttribute("content"));
    titles.add(info.name);
    if (path === "/" || path === "/home") {
      const faq = page.locator("#faq details");
      const entries = info.hasPart.mainEntity;
      expect(entries).toHaveLength(8);
      await expect(faq).toHaveCount(entries.length);
      const qr=page.locator("#qr-attendance");
      await expect(qr).toContainText("‘QR 생성’");
      await expect(qr).toContainText("‘QR 다시 발급’");
      for (const [i, entry] of entries.entries()) {
        const answer = faq.nth(i).locator("p");
        await expect(faq.nth(i).locator("summary")).toHaveText(entry.name);
        await expect(answer).toContainText(entry.acceptedAnswer.text);
        expect(entry.url).toBe(canonical+"#"+await answer.getAttribute("id"));
      }
      await expect(page.locator(".mp-plans")).toHaveCount(0);
    }
    if (path === "/pricing") {
      const rows = info.mainEntity.itemListElement;
      expect(rows).toHaveLength(3);
      for (const [i, item] of rows.entries()) {
        await expect(page.locator(".mp-plans thead th").nth(i+1)).toContainText(item.name);
        const price = await page.locator(".mp-costs tr:first-child td").nth(i).textContent();
        expect(item.description).toContain(price);
      }
    }
  }
  expect(titles.size).toBe(paths.length);
});

test("사이트맵과 공개 텍스트에는 대표 문서만 안내하고 개인 화면을 제외한다", async ({request}) => {
  const robots = await request.get("/robots.txt");
  expect(robots.headers()["content-type"]).toContain("text/plain");
  expect(await robots.text()).toContain("Sitemap: https://mvpass.kr/sitemap.xml");
  expect(await robots.text()).toContain("Disallow: /v1/");
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.headers()["content-type"]).toContain("xml");
  const links = Array.from((await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g), m=>m[1]);
  expect(links).toEqual(paths.map(path=>"https://mvpass.kr"+path));
  const text = await (await request.get("/llms.txt")).text();
  for(const url of links) expect(text).toContain(url);
  expect(text).toContain("대표자 서지완");
  expect(text).not.toMatch(/\/(admin|apply|member|v1)/);
  for (const path of ["/apple-icon.png","/favicon.ico","/icon.svg"]) {
    const icon = await request.get(path);
    expect(icon.status()).toBe(200);
    expect(icon.headers()["content-type"]).toContain("image/");
  }
});

test("스크립트 없이도 모바일에서 가이드와 출석 안내, 제출 서식, 가격으로 이동한다", async ({page}) => {
  await page.setViewportSize({width:320,height:667});
  await page.goto("/");
  await expect(page.locator("#overview h2")).toBeVisible();
  await expect(page.locator("#desk + #kiosk .mp-register")).toHaveCSS("position","static");
  await page.locator(".mp-actions").getByRole("link",{name:"도입 가이드"}).click();
  await expect(page.getByRole("heading",{level:1})).toHaveText("무브패스 도입 가이드");
  const guide=page.locator("#check-in");
  await expect(guide.getByRole("link",{name:"QR 출석 방법 보기"})).toHaveAttribute("href","/guide/qr-attendance");
  await expect(guide.locator("ol strong")).toHaveText(["QR 생성","QR 출석"]);
  for(const label of ["키오스크 로그인","회원 로그인"]){
    await expect(guide.getByText(label,{exact:true})).toBeVisible();
  }
  for (const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:850});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
  await page.getByRole("navigation",{name:"도입 가이드 목차"}).getByText("실적 보고와 제출 서식").click();
  await expect(page.locator("#reports h2")).toBeInViewport();
  await expect(page.locator("#reports")).toContainText("스탠다드");
  await page.getByRole("link",{name:"등급별 기능과 비용 비교"}).click();
  await expect(page).toHaveURL(/\/pricing$/);
});

test("업무별 안내는 검색 원문에 있고 휴대폰과 데스크톱에서 이동할 수 있다", async ({page, request}) => {
  await page.setViewportSize({width:320, height:740});
  await page.goto("/guide");
  await expect(page.locator("#representative")).toContainText("서지완");
  const links = page.getByRole("navigation",{name:"업무별 안내"}).getByRole("link");
  await expect(links).toHaveCount(topics.length);
  for (const [i, topic] of topics.entries()) {
    await links.nth(i).click();
    expect(new URL(page.url()).pathname).toBe(topic);
    await expect(page.getByRole("heading",{level:1})).toHaveCount(1);
    await expect(page.getByRole("article").locator("section")).toHaveCount(5);
    if(topic==="/guide/qr-attendance"){
      const retry=page.locator("article #retry");
      for(const text of ["아이디 찾기","비밀번호 재설정","비밀번호 변경","일회용 코드","10분","회원 QR도 만료"]){
        await expect(retry).toContainText(text);
      }
    }
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:850});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    }
    const toc = page.getByRole("navigation",{name:"본문 목차"}).getByRole("link");
    await toc.nth(1).click();
    await expect(page.locator("article section:target h2")).toBeInViewport();
    await page.setViewportSize({width:320,height:740});
    await page.locator(".mp-parent-link").click();
    await expect(page.locator("#work")).toBeInViewport();
  }
  expect((await request.get("/guide/unknown")).status()).toBe(404);
});
