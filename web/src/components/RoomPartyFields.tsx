"use client";

import { useState } from "react";
import { bands, memberRequired, roleOf, roleOptions, type Role, type RosterPolicy } from "@/lib/roomParty";
import { Picker } from "./Picker";
import styles from "./roomParty.module.css";

const ageOptions=Object.entries(bands).map(([value,label])=>({value,label}));

function CompanionFields({index,policy}:{index:number;policy:RosterPolicy}){
  const [role,setRole]=useState<Role>("adult");
  const [account,setAccount]=useState(false);
  const required=memberRequired(policy,role);
  const member=required||policy.mode==="mixed"&&account;
  const choices=policy[role];
  const key="guest_"+index+"_";
  const title="동반자 "+(index+1);
  return <fieldset className={styles.person}>
    <legend>{title}</legend>
    <div className={styles.inputs}>
      <label>역할<Picker label={title+" 역할"} name={key+"role"} value={role} options={roleOptions}
        onChange={value=>{setRole(roleOf(value));setAccount(false);}}/></label>
      {!required&&policy.mode==="mixed"&&<label>확인 방법
        <Picker label={title+" 확인 방법"} value={member?"member":"guest"}
          options={[{value:"guest",label:"간편 입력"},{value:"member",label:"회원 확인"}]}
          onChange={v=>setAccount(v==="member")}/>
      </label>}
    </div>
    {member?<label key={role}>회원 참여 번호
      <input name={key+"code"} required type="text" inputMode="numeric" pattern="[0-9]{12}" autoComplete="off"
        placeholder="숫자 12자리" maxLength={12}/>
    </label>:choices.length>0&&<div className={styles.inputs} key={role}>
      {choices.includes("name")&&<label>이름<input name={key+"name"} autoComplete="off" required maxLength={64}/></label>}
      {choices.includes("phone")&&<label>연락처<input type="tel" name={key+"phone"} autoComplete="off" inputMode="tel"
        maxLength={13} pattern={"0[0-9\\- ]{8,12}"} required/></label>}
      {choices.includes("band")&&<label>연령대<Picker name={key+"band"} label={title+" 연령대"}
        placeholder="연령대 선택" required options={ageOptions}/></label>}
    </div>}
  </fieldset>;
}

export function RoomPartyFields({policy,quantity}:{policy?:RosterPolicy|null;quantity:number}){
  if(!policy||!Number.isSafeInteger(quantity)||quantity<2||quantity>policy.maximum+1)return null;
  return <section className={styles.roster} aria-label="동반자 명단">
    <input name="with_party" type="hidden" value="1"/>
    <h3>동반자 {quantity-1}명</h3>
    <p>신청자를 제외하고 입력해 주세요. {policy.youth_per_leader>0&&
      "청소년 "+policy.youth_per_leader+"명마다 동반 인솔자가 1명 이상 필요합니다."}</p>
    {policy.mode!=="simple"&&<p>회원은 회원 홈에서 이 장소와 역할을 선택해 참여 번호를 발급해 주세요.
      {policy.member_leaders&&" 인솔자는 회원 확인이 필요합니다."}</p>}
    {Array.from({length:quantity-1},(_,index)=><CompanionFields key={index} index={index} policy={policy}/>)}
    <p>명단은 신청 처리와 이용 확인을 위해 종료 후 최대 30일간 보관합니다. 허락받은 정보만 입력해 주세요.</p>
    <label className="check"><input key={quantity} type="checkbox" name="party_confirmed" required/>동반자에게 정보 제공을 허락받았습니다.</label>
  </section>;
}
