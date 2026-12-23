import {expect,test} from "@playwright/test";

test.use({hasTouch:true,isMobile:true,viewport:{width:1360,height:850}});

test("화면 폭이 바뀔 때 이동한 출석 바로가기는 이전 장면 복원보다 우선한다",async({page})=>{
  await page.goto("/home#face-result");
  const stage=page.locator(".mp-attendance-stage");
  await expect(stage).toHaveAttribute("data-state","matched");
  // Fragment navigation lands before the scheduled resize measurement.
  await page.evaluate(()=>{
    window.addEventListener("resize",()=>{
      location.hash="face-check-in";
      document.getElementById("face-check-in")?.scrollIntoView({behavior:"instant"});
    },{once:true});
  });
  await page.setViewportSize({width:390,height:850});
  await expect(page).toHaveURL(/#face-check-in$/);
  const anchor=page.locator("#face-check-in");
  await anchor.evaluate(()=>new Promise<void>(resolve=>{
    requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()));
  }));
  await expect.poll(()=>anchor.evaluate(node=>Math.abs(node.getBoundingClientRect().top))).toBeLessThanOrEqual(2);
  await expect(stage).toHaveAttribute("data-state","face");
  await expect(stage.getByRole("button",{name:"얼굴인식",exact:true})).toBeInViewport();
});

test("이전 주소가 남아 있어도 직접 고른 화면은 주소창 높이 변화 후 유지한다",async({page})=>{
  await page.goto("/home#face-check-in");
  const stage=page.locator(".mp-attendance-stage");
  await expect(stage).toHaveAttribute("data-state","face");
  await stage.getByRole("button",{name:"QR 출석",exact:true}).click();
  await expect(stage).toHaveAttribute("data-state","login");
  await page.setViewportSize({width:1360,height:772});
  await expect(page).toHaveURL(/#face-check-in$/);
  await expect(stage.getByRole("button",{name:"회원 로그인 시연"})).toBeInViewport();
  await expect(stage).toHaveAttribute("data-state","login");
});
