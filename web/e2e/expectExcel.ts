import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

export async function expectExcel(page:Page,name:string,dated=false){
  // Distinguish the dialog action from a second Excel button behind it.
  const excel=dated?page.locator('button[title^="'+name+'"][title$=" Excel 다운로드"]')
    :page.getByTitle(name+" Excel 다운로드",{exact:true});
  await expect(excel,name).toBeEnabled();
  await expect(excel,name).toHaveAccessibleName("Excel");
  await excel.scrollIntoViewIfNeeded();
  await expect.poll(()=>excel.evaluate(node=>{
    const r=node.getBoundingClientRect();
    return r.left>=-1 && r.right<=window.innerWidth+1;
  }),{message:name}).toBeTruthy();
  const mark=excel.locator(".excel-mark");
  await expect(mark).toBeVisible();
  const loaded=await mark.evaluate(async node=>{
    const src=getComputedStyle(node).backgroundImage.match(/url\(["']?([^"')]+)/)?.[1];
    if(!src)return false;
    const image=new Image();
    image.src=src;
    await image.decode();
    return image.naturalWidth>0;
  });
  expect(loaded,name).toBeTruthy();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),{message:name}).toBeLessThanOrEqual(1);
  const [file]=await Promise.all([page.waitForEvent("download"),excel.click()]);
  const filename=file.suggestedFilename().normalize("NFC");
  if(dated){
    expect(filename).toContain(name);
    expect(filename).toMatch(/\.xlsx$/);
  }else expect(filename).toBe("MovePass-"+name+".xlsx");
  await expect(file.failure()).resolves.toBeNull();
  expect((await readFile(await file.path())).subarray(0,4)).toEqual(Buffer.from([80,75,3,4]));
}
