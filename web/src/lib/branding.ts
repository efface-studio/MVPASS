import type { CSSProperties } from "react";

export interface Branding {
  revision: number;
  accent: string|null;
  logo: string|null;
}

export const defaultBrand:Branding={revision:0,accent:null,logo:null};
export const colorPattern=/^#[0-9a-f]{6}$/i;

function luminance(rgb:number[]) {
  const weights=[0.2126,0.7152,0.0722];
  return rgb.reduce((sum,channel,i)=>{
    const value=channel/255;
    return sum+(weights[i]??0)*(value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4);
  },0);
}

// Preserve the chosen fill. Use a darker shade of the same hue for text on white.
export function accentStyle(accent?:string|null):CSSProperties|undefined {
  if(!accent||!colorPattern.test(accent))return;
  const rgb=[1,3,5].map(index=>Number.parseInt(accent.slice(index,index+2),16));
  const text=[...rgb];
  while(luminance(text)>0.16)text.forEach((value,i)=>{text[i]=Math.floor(value*.95);});
  return {
    "--color-sea":"rgb("+text.join(",")+")",
    "--brand-fill":accent,
    "--brand-on":luminance(rgb)>0.179?"#000000":"#ffffff",
  } as CSSProperties;
}

export async function prepareLogo(file:File):Promise<string>{
  if(!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size>5*1024*1024){
    throw Error("5MB 이하의 PNG, JPG 또는 WebP 이미지를 선택하세요.");
  }
  const bitmap=await createImageBitmap(file).catch(()=>{throw Error("이미지를 읽을 수 없습니다. 파일을 확인하세요.");});
  try{
    const canvas=document.createElement("canvas");
    const ctx=canvas.getContext("2d");
    if(!ctx)throw Error("이 브라우저에서는 이미지 크기를 조절할 수 없습니다.");
    for(const width of [720,600,480,360,300,240]){
      const scale=Math.min(1,width/bitmap.width,width/3/bitmap.height);
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));
      canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      ctx.imageSmoothingQuality="high";
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL("image/png").split(",")[1];
      if(data&&data.length<=120000)return data;
    }
    throw Error("로고 용량이 너무 큽니다. 단순한 이미지를 선택하세요.");
  }finally{bitmap.close();}
}
