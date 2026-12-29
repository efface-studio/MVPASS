"use client";

import { attributes, defaults, fieldLabel, modes, roleLabel, roles, type Mode, type RosterPolicy } from "@/lib/roomParty";
import { Picker } from "./Picker";
import { include, Numeric, Section, Toggle } from "./PolicyControls";
import styles from "./roomParty.module.css";

interface Props {
  options?:RosterPolicy|null;
  accounts:boolean;
  change:(settings:RosterPolicy|null)=>void;
}

export function RoomPartySettings({options,accounts,change}:Props) {
  function patch(changes:Partial<RosterPolicy>) {
    if(options)change({...options,...changes});
  }
  function modeChanged(value:string){
    if(value==="count")return change(null);
    if(value!=="simple"&&value!=="members"&&value!=="mixed")return;
    const mode:Mode=value;
    change({...options??defaults(mode),mode,...(mode==="simple"?{count_quota:false,member_leaders:false}:{})});
  }
  const label=options?modes[options.mode]:"인원만 확인";
  return <Section title="동반자 명단" status={label}>
    <label>신청자를 제외한 동반자
      <Picker label="동반자 확인 방법" value={options?.mode??"count"} onChange={modeChanged} options={[
        {value:"count",label:"인원만 확인"},
        ...Object.entries(modes).map(([value,label])=>({value,label,disabled:!accounts&&value!=="simple"})),
      ]}/>
    </label>
    {!options?<p>신청자가 이용 인원만 입력합니다. 동반자의 개인정보는 받지 않습니다.</p>:<>
      <p>신청자를 제외한 인원만큼 명단을 받습니다. 예약 후 인원수 변경은 제한됩니다.</p>
      <div className="policy-grid">
        <Numeric label="최대 동반자 수" value={options.maximum} min={1} max={100} change={maximum=>patch({maximum})}/>
        <Numeric label="인솔자 1명당 청소년 수" value={options.youth_per_leader} max={100}
          change={youth_per_leader=>patch({youth_per_leader})}/>
      </div>
      <p>{options.youth_per_leader?
        "동반자 중 인솔자만 포함합니다. 청소년 "+(options.youth_per_leader+1)+"명부터 인솔자 2명이 필요합니다.":
        "청소년 수를 0으로 두면 인솔자를 필수로 두지 않습니다."}</p>
      {options.mode!=="simple"&&<>
        <p>회원은 본인이 발급한 일회용 참여 번호로 확인합니다. 역할은 회원이 직접 선택합니다.</p>
        {options.mode==="mixed"&&<Toggle value={options.member_leaders} change={member_leaders=>patch({member_leaders})}>
          인솔자는 회원 확인 필수
        </Toggle>}
        <Toggle value={options.count_quota} change={count_quota=>patch({count_quota})}>
          동반 회원의 개인 이용 한도에도 반영
        </Toggle>
      </>}
      {options.mode!=="members"&&<>
        <h4>간편 입력 시 받을 항목</h4>
        <p>선택한 항목은 필수입니다. 선택하지 않으면 역할만 확인합니다.</p>
        {roles.filter(role=>role!=="leader"||!options.member_leaders).map(role=>
          <div className={styles.fields} role="group" aria-label={roleLabel[role]+" 수집 항목"} key={role}>
            <strong>{roleLabel[role]}</strong>
            {attributes.map(item=><Toggle key={item} value={options[role].includes(item)}
              change={enabled=>patch({[role]:include(options[role],item,enabled)})}>{fieldLabel[item]}</Toggle>)}
          </div>)}
      </>}
    </>}
  </Section>;
}
