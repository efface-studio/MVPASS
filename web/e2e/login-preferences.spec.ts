import { test, expect } from "@playwright/test";

for (const operator of [false,true]) {
  test((operator?"운영자":"기관 관리자")+" 기본 자동 로그인, 선택 해제 및 로그아웃", async ({page,context}) => {
    const org=process.env.FP_TEST_ORGANIZATION;
    const name=operator?process.env.FP_TEST_CONTROL_LOGIN:"owner";
    const password=operator?process.env.FP_TEST_CONTROL_PASSWORD:process.env.FP_TEST_PASSWORD;
    test.skip(operator&&!name,"운영자 테스트 계정 필요");
    if(!org?.startsWith("qa-")||!name||!password||(operator&&!name.startsWith("browser-"))){
      throw Error("격리된 브라우저 테스트 환경이 필요합니다.");
    }
    const button=(label:string)=>page.getByRole("button",{name:label,exact:true});
    const choice=page.getByRole("checkbox",{name:"자동 로그인",exact:true});
    const details=async()=>{
      const cookie=(await context.cookies()).find(c=>c.name===(operator?"mvpass_platform":"fp_session"));
      return cookie && {persistent:cookie.expires>0,httpOnly:cookie.httpOnly};
    };
    await page.setViewportSize({width:320,height:660});
    await page.goto(operator?"/operator":"/admin");
    for(const keep of [true,false]){
      await expect(choice).toBeChecked();
      if(!keep){
        await choice.focus();
        await choice.press("Space");
        await expect(choice).not.toBeChecked();
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      if(!operator)await page.getByLabel("조직 코드").fill(org);
      await page.getByLabel(operator?"운영자 아이디":"계정",{exact:true}).fill(name);
      await page.getByLabel("비밀번호",{exact:true}).fill(password);
      await button("로그인").click();
      await expect(button("통합 검색 열기")).toBeVisible();
      expect(await details()).toEqual({persistent:keep,httpOnly:true});
      await page.reload();
      await expect(button("통합 검색 열기")).toBeVisible();
      await page.setViewportSize({width:1280,height:830});
      await button(operator?"운영자 계정":"내 계정").click();
      await button("로그아웃").click();
      await expect(choice).toBeVisible();
      expect(await details()).toBeUndefined();
      await page.reload();
      await expect(choice).toBeVisible();
      await page.setViewportSize({width:320,height:660});
    }
  });
}
