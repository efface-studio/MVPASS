import { Picker } from "../Picker";
import { useId, useState } from "react";
import { ListSearch } from "../ListSearch";
import { ChevronDown, LayoutDashboard, MonitorSmartphone, Tablet } from "lucide-react";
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
  oauth_naver:{on:["web"],text:"네이버 계정으로 이 기관의 회원 웹에 로그인합니다. 운영자 메뉴에서 공통 키를 등록해야 노출됩니다."},
  oauth_kakao:{on:["web"],text:"카카오 계정으로 이 기관의 회원 웹에 로그인합니다. 운영자 메뉴에서 공통 키를 등록해야 노출됩니다."},
  oauth_google:{on:["web"],text:"Google 계정으로 이 기관의 회원 웹에 로그인합니다. 운영자 메뉴에서 공통 키를 등록해야 노출됩니다."},
  member_profile:{on:["web","admin"],text:"실제 이용자의 생년월일과 거주 여부를 받고, 연령에 따라 동의와 승인 절차를 구분해 회원번호를 발급합니다."},
  kiosk_join:{on:["kiosk","admin"],text:"휴대전화 없이도 회원 웹과 같은 가입·동의 절차를 진행합니다. 지점별로 접수를 열 수 있습니다."},
  facility_home:{on:["web"],text:"지점마다 사용 가능한 공간과 물품을 한 메뉴에 모아 보여 줍니다."},
  program_calendar:{on:["web","admin"],text:"날짜를 선택하면 일정과 장소, 남은 자리를 보고 바로 신청할 수 있습니다."},
  facility_visit:{on:channels,text:"공간 예약을 회원 전용으로 바꿉니다. 예약이 바로 확정되고 키오스크에서 이용 시작과 종료를 확인합니다."},
  facility_party:{on:channels,text:"대표자가 동반 회원의 이름과 번호를 입력하고 현장에서 실제 방문자를 확인합니다."},
  facility_walkin:{on:["kiosk","admin"],text:"예약이 없거나 미방문으로 해제된 공간을 현장에서 이용합니다."},
  facility_blocks:{on:channels,text:"담당자가 행사나 대관 등으로 사용할 수 없는 날짜와 시간을 지정합니다."},
  facility_report:{on:["admin"],text:"실제 이용자 수를 지점·분류·공간별로 조회하고 연령·성별·거주지별로 집계합니다."},
  facility_correct:{on:["admin"],text:"기관 최고 관리자가 이용이 끝난 기록을 고치고 수정 이력과 사유를 남깁니다."},
  facility_csv:{on:["admin"],text:"시설 이용 실적을 CSV로 저장합니다. Excel도 허용하면 청소년센터 지정 양식에서 통합 실적관리를 내려받을 수 있습니다."},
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
  xlsx:{on:["admin"],text:"사용자, 출석, 예약, 신청 등 허용된 목록을 Excel 파일로 내려받습니다."},
  report_pdf:{on:["admin"],text:"지정 양식의 실적 보고서를 PDF로 출력합니다."},
  report_excel:{on:["admin"],text:"지정 양식의 실적 보고서를 Excel로 출력합니다."},
  audit:{on:["admin"],text:"관리자의 정보 조회와 변경 내역을 확인합니다."},
};

function requirement(key:Feature,screen:Screen,selected:Feature[]) {
  if(key==="facility_visit"&&screen==="web"&&!selected.includes("online"))return "온라인 신청 필요";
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
    const {label}=screens[channel];
    const needs=selected&&requirement(feature,channel,selected);
    return <span className={"channel-"+channel+(needs?" channel-inactive":"")} key={channel}>
      {label}{needs&&" · "+needs}
    </span>;
  })}</span>;
}

interface Props {
  user: Operator;
  plan: Plan;
  selected: Feature[];
  previous?: Feature[];
  toggle:(option:Option)=>void;
}

export function FeatureChannels({user,plan,selected,previous,toggle}:Props) {
  const [screen,filter]=useState<Screen|"all">("all");
  const [status,narrow]=useState("all");
  const [query, search] = useState("");
  const [expanded, explain] = useState(false);
  const [folded, fold] = useState<string[]>([]);
  const term = query.trim().toLowerCase();
  const id=useId();
  const options=user.options.filter(option=>usage[option.key]);
  const matching=options.filter(o=>(screen==="all"||usage[o.key].on.includes(screen))&&
    (!term || (o.name + " " + o.group + " " + usage[o.key].text).toLowerCase().includes(term)) &&
    (status==="all" || (status==="changed" ? previous?.includes(o.key)!==selected.includes(o.key) :
      selected.includes(o.key)===(status==="on"))));
  const groups=[...new Set(matching.map(o=>o.group))];
  const filtered = !!term || screen !== "all" || status !== "all";
  const open = groups.some(group => !folded.includes(group));
  return <>
    <div className="channel-filter">
      <div role="group" aria-label="적용 화면">
        <button type="button" aria-pressed={screen==="all"} onClick={()=>{filter("all"); fold([]);}}>전체 화면</button>
        {channels.map(key=>{
          const {Icon,label}=screens[key];
          const count=options.filter(o=>usage[o.key].on.includes(key)&&selected.includes(o.key)&&!requirement(o.key,key,selected)).length;
          return <button type="button" key={key} aria-pressed={screen===key} aria-label={label} onClick={()=>{filter(key); fold([]);}}>
            <Icon size={16} aria-hidden/>{label}<span>{count}</span>
          </button>;
        })}
      </div>
      <div className="channel-search">
        <ListSearch label="기관 기능 검색" value={query} placeholder="기능명 또는 설명 검색" onChange={q => {search(q); fold([]);}}/>
        <Picker label="기능 선택 상태" value={status} onChange={value=>{narrow(value);fold([]);}}
        options={[{value:"all",label:"전체 상태"},{value:"on",label:"선택한 기능"},{value:"off",label:"미선택 기능"},
          ...(previous?[{value:"changed",label:"변경한 기능"}]:[])]}/>
      </div>
    </div>
    <div className="channel-result">
      <span role="status">{filtered ? "검색 결과" : "전체"} {matching.length}개</span>
      <button type="button" className="link" aria-pressed={expanded} onClick={() => explain(!expanded)}>
        {expanded ? "설명 숨기기" : "설명 보기"}
      </button>
      {!!groups.length && <button type="button" className="link" onClick={() => fold(open ? groups : [])}>
        {open ? "모두 접기" : "모두 펼치기"}
      </button>}
    </div>
    {groups.map((group,index) => {
      const items = matching.filter(o => o.group === group);
      const visible = !folded.includes(group);
      const regionId = id + "options-" + index;
      return <section className="channel-group" key={group}>
        <h3><button type="button" aria-expanded={visible} aria-controls={regionId}
          onClick={() => fold(groups => visible ? [...groups, group] : groups.filter(g => g !== group))}>
          {group}<small>{items.filter(o => selected.includes(o.key)).length} / {items.length}</small><ChevronDown size={15}/>
        </button></h3>
        <div className="op-options" id={regionId} hidden={!visible}>
      {items.map(o=>{
        const checked=selected.includes(o.key);
        const missing=o.any_of.length>0&&!o.any_of.some(k=>selected.includes(k));
        const extra=!rankAllows(plan,o);
        const note=o.opt_in&&!checked?(extra?"별도 선택 · 등급 외 추가 가능":"별도 선택"):extra?(checked?"등급 외 추가 기능":user.plans[o.minimum]+" 기본 · 추가 가능"):missing?"연결할 기능 선택 필요":"";
        const changed = previous && previous.includes(o.key) !== checked;
        return <label key={o.key} className="check channel-option">
          <input type="checkbox" aria-label={o.name} aria-describedby={id+o.key} checked={checked} onChange={()=>toggle(o)}/>
          <span className="channel-content">
            <strong>{o.name}{changed && <span className="channel-changed">{checked ? "추가" : "해제"}</span>}</strong>
            <span id={id+o.key}>
              <ChannelLabels feature={o.key} selected={selected}/>
              <small className={expanded ? "channel-description" : "sr-only"}>{usage[o.key].text}</small>
              {note&&<small className={extra&&checked?"op-added":"channel-note"}>{note}</small>}
            </span>
          </span>
        </label>;
      })}
        </div>
      </section>;
    })}
    {!matching.length&&<div className="channel-empty">조건에 맞는 기능이 없습니다.
      <button type="button" className="link" onClick={()=>{filter("all");narrow("all");search("");fold([]);}}>필터 초기화</button>
    </div>}
  </>;
}
