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

test("화면 회전 중 이전 스크롤이 남아 있어도 새 출석 주소에 도착한다",async({page})=>{
  await page.setViewportSize({width:390,height:850});
  await page.goto("/home#qr-check-in");
  const stage=page.locator(".mp-attendance-stage");
  await expect(stage).toHaveAttribute("data-state","scan");
  await page.evaluate(()=>{
    window.addEventListener("resize",()=>{
      // In Chrome a smooth scroll can retain the old offset for the resize
      // frame, even though the new fragment has already been committed.
      const top=window.scrollY;
      location.hash="face-check-in";
      window.scrollTo({top,behavior:"instant"});
    },{once:true});
  });
  await page.setViewportSize({width:1360,height:850});
  await expect(page).toHaveURL(/#face-check-in$/);
  await expect(stage).toHaveAttribute("data-state","face");
  await expect(stage.getByRole("button",{name:"얼굴인식",exact:true})).toBeInViewport();
  await expect.poll(()=>page.locator("#face-check-in").evaluate(el=>Math.abs(el.getBoundingClientRect().top))).toBeLessThanOrEqual(2);
});

test("뒤로·앞으로 이동해도 출석 단계별 방문 기록을 바꾸지 않는다",async({page})=>{
  await page.goto("/home#face-check-in");
  const stage=page.locator(".mp-attendance-stage");
  await expect(stage.getByRole("button",{name:"얼굴인식",exact:true})).toBeInViewport();
  await page.evaluate(()=>{location.hash="member-home";});
  await expect(stage).toHaveAttribute("data-state","member");
  await page.goBack();
  await expect(page).toHaveURL(/#face-check-in$/);
  await expect(stage).toHaveAttribute("data-state","face");
  await page.goForward();
  await expect(page).toHaveURL(/#member-home$/);
  await expect(stage).toHaveAttribute("data-state","member");
});

test("회전 직후 이전 스크롤이 끝나는 경우에도 선택한 출석 단계로 이동한다",async({page})=>{
  await page.goto("/home#face-result");
  const stage=page.locator(".mp-attendance-stage");
  await expect(stage).toHaveAttribute("data-state","matched");
  await page.setViewportSize({width:390,height:850});
  await page.evaluate(async()=>{
    const overview=document.getElementById("overview")!;
    overview.scrollIntoView({behavior:"instant"});
    await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    const top=window.scrollY;
    location.hash="member-login";
    // The last frame of the previous navigation kept its own position.
    window.scrollTo({top,behavior:"instant"});
  });
  await expect(page).toHaveURL(/#member-login$/);
  await expect(stage).toHaveAttribute("data-state","login");
  await expect(stage.getByRole("button",{name:"회원 로그인 시연"})).toBeInViewport();
});
