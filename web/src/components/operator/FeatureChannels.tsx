import { useId, useState } from "react";
import { LayoutDashboard, MonitorSmartphone, Tablet } from "lucide-react";
import type { Feature, Plan } from "@/lib/features";
import { rankAllows, type Operator, type Option } from "./options";

const screens = {
  kiosk:{label:"키오스크",Icon:Tablet},
  web:{label:"사용자 웹",Icon:MonitorSmartphone},
  admin:{label:"기관 관리자",Icon:LayoutDashboard},
};
type Screen=keyof typeof screens;
const channels:Screen[]=["kiosk","web","admin"];

const usage:Record<Feature,{on:Screen[];text:string}>={
  youth_center:{on:["kiosk","web","admin"],text:"연령별 가입·법정대리인 증빙 확인, 회원 전용 공간 예약, 현장 이용과 실적 집계를 적용합니다. 별도 선택 항목입니다."},
  people:{on:["admin"],text:"회원 정보와 사업장별 이용 권한을 관리합니다."},
  member:{on:["web","admin"],text:"회원이 가입·로그인하고 관리자가 가입을 승인합니다."},
  kiosk:{on:["kiosk","admin"],text:"기기를 연결하고 사용 상태를 관리합니다."},
  multi:{on:["admin"],text:"한 기관에서 여러 사업장을 등록하고 전환합니다."},
  manual:{on:["admin"],text:"담당자가 회원을 찾아 직접 출석을 기록합니다."},
  kiosk_login:{on:["kiosk","admin"],text:"키오스크에서 회원 아이디와 비밀번호로 출석하거나 신청합니다."},
  qr:{on:["kiosk","web","admin"],text:"회원이 웹에서 만든 QR을 기기가 읽고 출석부에 기록합니다."},
  reservation:{on:["kiosk","admin"],text:"서비스 일정을 등록하고 예약자의 이용을 확인합니다."},
  face:{on:["kiosk","admin"],text:"단말에서 얼굴을 등록하고 인증 결과를 관리합니다."},
  offline:{on:["kiosk","admin"],text:"기기에서 출석한 기록을 연결이 복구되면 전송합니다."},
  visitor:{on:channels,text:"참가자를 모집하고 신청 명단과 참석 여부를 확인합니다."},
  room:{on:channels,text:"이용할 공간과 시간을 선택하고 신청을 처리합니다."},
  room_rules:{on:channels,text:"공간별 운영 시간과 마감, 즉시 확정 여부를 정해 모든 접수 경로에 적용합니다."},
  item:{on:channels,text:"물품을 신청하고 대여 수량과 반납을 관리합니다."},
  item_rules:{on:channels,text:"물품별로 회원 전용, 대여 한도, 수령 기한과 인계 방법을 설정합니다."},
  online:{on:["web","admin"],text:"관리자가 연 신청 링크로 웹에서 접수합니다."},
  clubs:{on:channels,text:"동아리 가입을 심사하고 활동별 출석부와 회원 전용 소식을 관리합니다."},
  frontdesk:{on:channels,text:"키오스크에서 입퇴장·단체 접수·즉시 대관을 처리하고, 온라인에서도 행사 대기를 받습니다."},
  onsite:{on:["kiosk","admin"],text:"사업장이 허용한 단말에서 현장 신청을 받습니다."},
  forms:{on:channels,text:"가입·신청 시 받을 정보를 정하고 입력 화면에 반영합니다."},
  xlsx:{on:["admin"],text:"출석과 이용 기록을 Excel 파일로 내려받습니다."},
  report_pdf:{on:["admin"],text:"지정 양식의 실적 보고서를 PDF로 출력합니다."},
  report_excel:{on:["admin"],text:"지정 양식의 실적 보고서를 Excel로 출력합니다."},
  audit:{on:["admin"],text:"관리자의 정보 조회와 변경 내역을 확인합니다."},
};

function requirement(key:Feature,screen:Screen,selected:Feature[]) {
  if(key==="clubs"&&screen==="kiosk"){
    if(!selected.includes("onsite"))return "현장 신청 필요";
    if(!selected.includes("qr")&&!selected.includes("kiosk_login"))return "회원 확인 필요";
  }
  if(!["room","visitor","item","forms","room_rules","item_rules"].includes(key))return;
  if(screen==="web"&&!selected.includes("online")&&!(key==="forms"&&selected.includes("member")))return "온라인 신청 필요";
  if(screen==="kiosk"&&!selected.includes("onsite"))return "현장 신청 필요";
}

export function ChannelLabels({feature,selected}:{feature:Feature;selected?:Feature[]}) {
  if(!usage[feature])return null;
  return <span className="channel-labels">{usage[feature].on.map(channel=>{
    const {Icon,label}=screens[channel];
    const needs=selected&&requirement(feature,channel,selected);
    return <span className={"channel-"+channel+(needs?" channel-inactive":"")} key={channel}>
      <Icon size={13} aria-hidden/>{label}{needs&&" · "+needs}
    </span>;
  })}</span>;
}

interface Props {
  user: Operator;
  plan: Plan;
  selected: Feature[];
  toggle:(option:Option)=>void;
}

export function FeatureChannels({user,plan,selected,toggle}:Props) {
  const [screen,filter]=useState<Screen|"all">("all");
  const [status,narrow]=useState("all");
  const id=useId();
  const options=user.options.filter(option=>usage[option.key]);
  const matching=options.filter(o=>(screen==="all"||usage[o.key].on.includes(screen))&&
    (status==="all"||selected.includes(o.key)===(status==="on")));
  const groups=[...new Set(matching.map(o=>o.group))];
  return <>
    <div className="channel-filter">
      <div role="group" aria-label="적용 화면">
        <button type="button" aria-pressed={screen==="all"} onClick={()=>filter("all")}>전체 화면</button>
        {channels.map(key=>{
          const {Icon,label}=screens[key];
          const count=options.filter(o=>usage[o.key].on.includes(key)&&selected.includes(o.key)&&!requirement(o.key,key,selected)).length;
          return <button type="button" key={key} aria-pressed={screen===key} aria-label={label} onClick={()=>filter(key)}>
            <Icon size={16} aria-hidden/>{label}<span>{count}</span>
          </button>;
        })}
      </div>
      <select aria-label="기능 선택 상태" value={status} onChange={e=>narrow(e.target.value)}>
        <option value="all">전체 상태</option><option value="on">선택한 기능</option><option value="off">선택하지 않은 기능</option>
      </select>
    </div>
    <p className="channel-result" role="status">{matching.length}개 표시 · 화면별 숫자는 선택한 기능 중 해당 화면에 적용되는 개수입니다.</p>
    {groups.map(group=><fieldset key={group} className="op-options">
      <legend>{group}</legend>
      {matching.filter(o=>o.group===group).map(o=>{
        const checked=selected.includes(o.key);
        const missing=o.any_of.length>0&&!o.any_of.some(k=>selected.includes(k));
        const extra=!rankAllows(plan,o);
        const note=extra?(checked?"등급 외 추가 기능":user.plans[o.minimum]+" 기본 · 추가 가능"):missing?"연결할 기능 선택 필요":"";
        return <label key={o.key} className="check channel-option">
          <input type="checkbox" aria-label={o.name} aria-describedby={id+o.key} checked={checked} onChange={()=>toggle(o)}/>
          <span><strong>{o.name}</strong>
            <span id={id+o.key}>
              <ChannelLabels feature={o.key} selected={selected}/>
              <small className="channel-description">{usage[o.key].text}</small>
              {note&&<small className={extra&&checked?"op-added":"channel-note"}>{note}</small>}
            </span>
          </span>
        </label>;
      })}
    </fieldset>)}
    {!matching.length&&<div className="channel-empty">조건에 맞는 기능이 없습니다.
      <button type="button" className="link" onClick={()=>{filter("all");narrow("all");}}>필터 초기화</button>
    </div>}
  </>;
}
