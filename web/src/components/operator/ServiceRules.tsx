import { Picker } from "../Picker";
import type {Feature} from "@/lib/features";
import type {Hours, Operations} from "@/lib/servicePolicy";

type Props={
  selected:Feature[];
  rules:Operations;
  update:(next:Operations)=>void;
  advanceDays?:number;
};
type Keys<T>={[K in keyof Operations]: Operations[K] extends T?K:never}[keyof Operations];
const weekdays=["월요일","화요일","수요일","목요일","금요일","토요일","일요일"];

function time(value:number){
  return String(Math.floor(value/60)).padStart(2,"0")+":"+String(value%60).padStart(2,"0");
}

function TimeInput({label,value,end,change}:{label:string;value:number;end?:boolean;change:(value:number)=>void}){
  return <input type="time" aria-label={label} required value={time(value%1440)}
    onChange={e=>{
      if(!e.target.value)return;
      const [hour=0,minute=0]=e.target.value.split(":").map(Number);
      change(hour*60+minute||(end?1440:0));
    }}/>;
}

export function ServiceRules({selected,rules,update,advanceDays}:Props){
  const has=(key:Feature)=>selected.includes(key);
  const merge=(next:Partial<Operations>)=>update({...rules,...next});
  const name=(key:Keys<string>,label:string)=>
    <label>{label}<input value={rules[key]} required maxLength={28} onChange={e=>merge({[key]:e.target.value})}/></label>;
  const number=(key:Keys<number>,label:string,min:number,max:number)=>
    <label>{label}<input type="number" value={Number.isNaN(rules[key])?"":rules[key]} min={min} max={max} required
      onChange={e=>merge({[key]:e.target.valueAsNumber})}/></label>;
  const check=(key:Keys<boolean>,label:string)=><label className="check">
    <input type="checkbox" checked={rules[key]} onChange={e=>merge({[key]:e.target.checked})}/>{label}</label>;
  const day=(index:number,hours:Hours)=>merge({weekly:rules.weekly.map((h,i)=>i===index?hours:h)});
  const choices=rules.facility_intervals??[];
  const longest=Math.max(rules.interval,...choices);
  const hoursProblem=has("facility_visit")&&(!rules.weekly.some(Boolean)||rules.weekly.some(h=>h&&h.end-h.start<longest));
  const limitsProblem=rules.age_limits.some((limit,i)=>i>0&&limit<=(rules.age_limits[i-1]??-1));
  return <section className="op-block op-rules">
    <h2>가입·시설 운영 규정</h2>
    <p>이 기관의 모든 지점에 적용합니다. 시설별 최대 이용 시간, 권장 인원과 이용불가 일정은 기관 관리자가 설정합니다.</p>
    <details open>
      <summary>화면에 표시할 메뉴 이름</summary>
      <div className="op-fields">
        {has("member_profile")&&name("signup_title","회원가입 메뉴")}
        {has("facility_home")&&name("facility_title","시설 통합 메뉴")}
        {has("room")&&name("room_title","공간 예약 메뉴")}
        {has("item")&&name("equipment_title","물품 대여 메뉴")}
        {has("visitor")&&name("program_title","행사·프로그램 메뉴")}
      </div>
    </details>
    {has("member_profile")&&<details open>
      <summary>회원 가입과 동의</summary>
      <div className="op-fields">
        {name("area","거주지 기준 지역")}
        {number("guardian_age","본인이 가입할 수 있는 만 나이 (14~19세)",14,19)}
        {number("pending_days","미승인 정보 보관 기간 (1~30일)",1,30)}
      </div>
      <p className="op-hint">안내한 보관 기간은 신청별로 유지됩니다. 지역을 바꾸면 기존 회원은 내 정보에서 새 기준의 거주 여부를 확인합니다.</p>
    </details>}
    {has("facility_visit")&&<>
      <details>
        <summary>공간 예약 요일과 시간</summary>
        <p className="op-hint">한국 시간 기준입니다. 종료 시각을 00:00으로 지정하면 다음 날 0시에 마감합니다.</p>
        <div className="op-hours">{rules.weekly.map((hours,i)=><div key={weekdays[i]}>
          <label className="check"><input type="checkbox" checked={!!hours} onChange={()=>day(i,hours?null:{start:540,end:1080})}/>{weekdays[i]}</label>
          {hours?<div>
            <TimeInput label={weekdays[i]+" 운영 시작"} value={hours.start} change={start=>day(i,{...hours,start})}/>
            <span>~</span>
            <TimeInput label={weekdays[i]+" 운영 종료"} end value={hours.end} change={end=>day(i,{...hours,end})}/>
          </div>:<span>휴무</span>}
        </div>)}</div>
        {hoursProblem&&<p role="alert" className="notice error">운영일을 선택하고 각 운영 시간을 {longest}분 이상으로 지정해 주세요.</p>}
        <div className="op-fields">
          <label>예약 단위<Picker label="예약 단위" value={String(rules.interval)} onChange={choice=>{
            const value=Number(choice);
            if(value===15||value===30||value===60)merge({interval:value});
          }} options={[15,30,60].map(n=>({value:String(n),label:n+"분"}))}/></label>
          {number("advance_days","며칠 전부터 예약할 수 있나요?",rules.same_day?0:1,365)}
          {number("notice","시작 몇 분 전까지 예약할 수 있나요?",0,1440)}
          {number("cancel_notice","시작 몇 분 전까지 취소할 수 있나요?",0,1440)}
          {check("same_day","당일 예약 허용")}
          {rules.same_day&&<label>당일 접수 마감<TimeInput label="당일 접수 마감" end value={rules.cutoff} change={cutoff=>merge({cutoff})}/></label>}
        </div>
        {has("room_rules")&&<fieldset className="op-unit-options">
          <legend>기관 관리자가 선택할 수 있는 단위</legend>
          <p className="op-hint">허용한 단위로 사업장과 방마다 다르게 설정할 수 있습니다. 모두 해제하면 기관 기본값 {rules.interval}분을 적용합니다.</p>
          <div>{([15,30,60] as const).map(minutes=><label className="check" key={minutes}>
            <input type="checkbox" checked={choices.includes(minutes)}
              onChange={e=>merge({facility_intervals:e.target.checked?[...choices,minutes]:choices.filter(n=>n!==minutes)})}/>
            {minutes}분
          </label>)}</div>
          <p className="op-hint">해제한 단위의 설정은 보관합니다. 다시 허용하면 기존 설정이 적용됩니다.</p>
        </fieldset>}
        {advanceDays!==undefined&&<p className="op-hint">주소·이용 정책에 지정한 기관의 사전 신청 한도 {advanceDays}일을 넘을 수 없습니다. 더 짧은 기간을 적용합니다.</p>}
      </details>
      <details>
        <summary>키오스크 방문 확인과 현장 이용</summary>
        <div className="op-fields">
          {check("number_lookup","회원번호로 확인")}
          {check("birth_lookup","이름과 생년월일로 확인")}
          {number("early_minutes","시작 몇 분 전부터 방문 확인을 받나요?",0,1440)}
          {number("release_minutes","시작 후 미방문 예약 해제 (분)",1,1440)}
          {has("facility_party")&&number("party_limit","대표자를 포함한 이용 인원 상한 (명)",2,501)}
        </div>
        <p className="op-hint">회원번호와 이름 조회를 모두 끄려면 QR 출석 또는 키오스크 회원 로그인이 필요합니다.</p>
        {has("facility_walkin")&&<>
          <h3>예약 없이 이용할 때</h3>
          <div className="op-fields">
            {number("walk_min","대표자 최소 연령 (만 나이)",0,150)}
            {number("walk_max","대표자 최대 연령 (만 나이)",0,150)}
            {number("walk_hours","공간별 하루 이용 한도 (시간)",1,24)}
            {number("free_current","현재 시간대만 이용 시 면제 횟수 (하루)",0,24)}
          </div>
        </>}
      </details>
      <details>
        <summary>연령 구간과 실적 양식</summary>
        <label>{has("facility_csv")?"실적 파일 양식":"실적 집계 기준"}<Picker label={has("facility_csv")?"실적 파일 양식":"실적 집계 기준"} value={rules.report_format} onChange={value=>{
          if(value==="center")merge({report_format:"center",age_limits:[7,13,16,19,24]});
          else merge({report_format:"general"});
        }} options={[{value:"general",label:"일반 양식 · 지점 및 공간별 상세 실적"},{value:"center",label:"청소년센터 지정 양식 · 22열"}]}/></label>
        <p className="op-hint">방문일의 만 나이로 분류합니다. 각 구간의 마지막 나이를 입력하세요. 변경 전에 집계한 실적은 당시 기준으로 보관합니다.</p>
        <div className="op-limits">{rules.age_limits.map((limit,i)=>
          <label key={i}>{i+1}구간 상한<input required type="number" min={0} max={149}
            readOnly={rules.report_format==="center"} value={Number.isNaN(limit)?"":limit}
            onChange={e=>merge({age_limits:rules.age_limits.map((n,j)=>j===i?e.target.valueAsNumber:n)})}/></label>
        )}</div>
        {rules.report_format==="center"&&<p className="op-hint">지정 양식은 연령 구간이 고정됩니다. 시설 실적 CSV와 Excel 권한이 있으면 15개 시트의 통합 실적관리 파일도 받을 수 있습니다. 구간을 바꾸려면 일반 양식을 선택하세요.</p>}
        {limitsProblem&&<p role="alert" className="notice error">연령 구간은 낮은 나이부터 겹치지 않게 입력하세요.</p>}
      </details>
    </>}
  </section>;
}
