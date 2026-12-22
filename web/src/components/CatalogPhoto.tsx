import Image from "next/image";
import { useState } from "react";
import { type CatalogPhotoKey, catalogPhotos } from "@/lib/applications";

export function CatalogPhoto({photo,small=false}:{photo?:CatalogPhotoKey|null;small?:boolean}) {
  if (!photo || !Object.hasOwn(catalogPhotos,photo)) return null;
  return <Image className={small?"asset-thumb":"asset-photo"} src={"/catalog/"+photo+".webp"} alt={small?"":catalogPhotos[photo]+" 예시 사진"} width={960} height={640} unoptimized/>;
}

export function PhotoChoice({value}:{value?:CatalogPhotoKey|null}) {
  const [selected,select]=useState(value??"");
  return <div className="photo-choice" role="group" aria-label="안내 사진">
    <strong>안내 사진 (선택)</strong>
    <div>
      <button type="button" aria-pressed={!selected} onClick={()=>select("")}>사진 없음</button>
      {Object.entries(catalogPhotos).map(([key,label])=><button key={key} type="button" aria-pressed={selected===key} onClick={()=>select(key)}>
        <Image src={"/catalog/"+key+".webp"} alt="" width={120} height={80} unoptimized/>{label}
      </button>)}
    </div>
    <input type="hidden" name="photo" value={selected}/>
    <small>시연용 예시 사진입니다. 선택한 사진은 신청서에 표시됩니다.</small>
  </div>;
}
