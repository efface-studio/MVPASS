"use client";

import { useState } from "react";
import { localDate } from "@/lib/api";
import { applicationKinds, type Asset, type Kind } from "@/lib/applications";
import { CatalogPhoto } from "./CatalogPhoto";
import { Picker } from "./Picker";
import { CalendarField } from "./CalendarField";

interface FieldsProps {
  kind: Kind;
  assets: Asset[];
  organization: string;
  staff?: boolean;
}

export function ApplicationFields({kind,assets,organization,staff=false}: FieldsProps) {
  const [now] = useState(() => Math.floor(Date.now()/1000));
  const [resource,choose]=useState("");
  const type = applicationKinds[kind];
  const choices = assets.filter(asset=>asset.kind===kind);
  return <>
    {kind !== "visitor" && <>
      <CatalogPhoto photo={choices.find(choice=>choice.id===resource)?.photo}/>
      <label>{type.object}
        <Picker label={type.object} name="resource_id" value={resource} onChange={choose} required placeholder={type.object+" 선택"}
          options={choices.map(r => ({ value:r.id,label:r.name+" · "+ (kind==="room"?"정원 ":"보유 ")+r.units+type.unit }))}/>
      </label>
      <label>{type.units}<input type="text" inputMode="numeric" defaultValue="1" name="quantity" pattern="[1-9][0-9]{0,5}" maxLength={6} required/></label>
    </>}
    <label>시작 일시 (한국 시간)<CalendarField name="starts" label="시작 일시" defaultValue={localDate(now)} timed required/></label>
    <label>종료 일시 (한국 시간)<CalendarField name="ends" label="종료 일시" defaultValue={localDate(now+3600)} timed required/></label>
    <label>{kind==="visitor"?"방문자 이름":"신청자 이름"}<input autoComplete={staff?"off":"name"} name="name" maxLength={80} required/></label>
    <label>연락처<input type="tel" autoComplete={staff?"off":"tel-national"} name="phone" maxLength={15} placeholder="숫자로 입력해 주세요" required/></label>
    <label>소속 (선택)<input autoComplete={staff?"off":"organization"} name="affiliation" maxLength={80}/></label>
    {kind==="visitor" && <label>방문 대상<input name="host" autoComplete="off" placeholder="담당자 또는 부서" maxLength={80} required/></label>}
    <label>{kind==="visitor"?"방문 목적":"이용 목적 (선택)"}<input name="purpose" autoComplete="off" maxLength={80} required={kind==="visitor"} placeholder={kind==="visitor"?"회의, 납품 등":"필요한 경우에만 입력하세요"}/></label>
    <div className="request-consent">
      <details>
        <summary>개인정보 수집·이용 안내</summary>
        <p>{organization}에서 신청 확인, 일정 조율과 이용 내역 문의 대응을 위해 이름, 연락처{kind==="visitor"?", 방문 대상과 방문 목적":""}, 이용 일시와 신청 내역을 수집합니다. 선택 항목은 입력한 경우에만 수집합니다.</p>
        <p>이용 예정 종료 후 30일까지 보관하고, 취소·반려 시에는 신청자 정보를 즉시 삭제합니다. 필수 항목에 대한 동의를 거부할 수 있으며 이 경우 온라인 신청이 어렵습니다.</p>
      </details>
      <label className="check"><input type="checkbox" name="agree" required/>{staff?"신청자의 개인정보 수집·이용 동의를 확인했습니다.":"개인정보 수집·이용에 동의합니다. (필수)"}</label>
    </div>
  </>;
}
