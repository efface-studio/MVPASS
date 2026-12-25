"use client";

import { words, type Language } from "@/lib/publicLocale";
import { useState } from "react";
import {
  AlignCenter, AlignLeft, Bold, ChevronDown, FileSpreadsheet, Funnel,
  Grid2X2, Italic, PaintBucket, Sigma, Underline,
} from "lucide-react";

const ageGroups=["7세 이하","초등","중등","고등","20~24","25세 이상"] as const;
type Participant = [string,string,string,typeof ageGroups[number],"남"|"여"];

// Only invented initials, suffixes and districts are shipped. The mosaic
// contains no underlying contact details, even if styles are removed.
const participants: Participant[]=[
  ["김","28","중구","중등","여"],["박","51","용산구","초등","남"],
  ["이","03","중구","7세 이하","남"],["최","67","성동구","고등","여"],
  ["한","39","종로구","20~24","여"],["윤","42","중구","25세 이상","남"],
  ["임","15","중구","초등","여"],["정","94","마포구","중등","남"],
  ["장","80","용산구","고등","남"],["서","32","중구","초등","남"],
  ["강","73","성동구","25세 이상","여"],["조","26","중구","7세 이하","여"],
];
const summary=ageGroups.map(age=>{
  const count=participants.filter(person=>person[3]===age);
  const boys=count.filter(person=>person[4]==="남").length;
  return [age,boys,count.length-boys,count.length];
});
const male=participants.filter(person=>person[4]==="남").length;
const total=participants.length;
const metrics=[
  {name:"출석 건수",counts:[1032,1128,1248]},
  {name:"행사 참가자",counts:[126,145,168]},
  {name:"장소 대관",counts:[36,42,48]},
  {name:"물품 대여",counts:[58,74,82]},
];
const numbers=new Intl.NumberFormat("ko-KR");

function Mask() {
  return <span className="mp-redaction" role="img" aria-label="가림"/>;
}

const sheets=[
  {
    name:"참가자 명단", title:"행사 참가자 명단",
    columns:["번호","이름","연락처","거주지","연령","성별"],
    widths:[8,13,28,21,17,13],
    rows:participants.map(([initial,last,district,age,gender],i)=>[
      i+1, <span key="name">{initial}<Mask/></span>, <span key="phone">010-<Mask/>-<Mask/>{last}</span>,
      <span key="place">{district} <Mask/>동</span>,age,gender,
    ]),
  },
  {
    name:"연령·성별",title:"연령 및 성별 참가 현황",
    columns:["연령","남","여","합계"], widths:[31,23,23,23],
    rows:[...summary,["합계",male,total-male,total]],
  },
  {
    name:"분기 실적",title:"운영 실적 보고서",
    columns:["구분","10월","11월","12월","합계"], widths:[28,18,18,18,18],
    rows:metrics.map(({name,counts})=>[name,...[...counts,counts.reduce((a,b)=>a+b,0)].map(n=>numbers.format(n))]),
  },
] as const;

function Ribbon({title, quarter}:{title:string; quarter:boolean}) {
  return <div className="mp-ribbon" aria-hidden>
    <div className="mp-workbook"><i/><FileSpreadsheet/>청소년센터 · 2026년 4분기.xlsx</div>
    <div className="mp-menus"><b>홈</b> <span>삽입</span> <span>페이지 레이아웃</span> <span>수식</span> <span>데이터</span> <span>검토</span> <span>보기</span></div>
    <div className="mp-tools"><span>맑은 고딕<ChevronDown/></span><span>11<ChevronDown/></span>
      <Bold/><Italic/><Underline/><i/><Grid2X2/><PaintBucket/><i/><AlignLeft/><AlignCenter/><i/><Sigma/><Funnel/>
    </div>
    <div className="mp-formula"><span>{quarter ? "E3" : "A1"}<ChevronDown/></span><em>fx</em>{quarter ? "=SUM(B3:D3)" : title}</div>
  </div>;
}

export function QuarterGraph({lang}: {lang: Language}) {
  const t = words(lang);
  const labels = [
    t("출석 건수","Check-ins","签到次数","出席件数"),
    t("행사 참가자","Participants","活动参与者","イベント参加者"),
    t("장소 대관","Bookings","场地预约","施設予約"),
    t("물품 대여","Loans","物品借用","備品貸出"),
  ];
  return <div className="mp-totals">
    <div className="mp-period">{t("2026년 4분기 · 예시","Q4 2026 · Sample","2026 年第四季度 · 示例","2026年第4四半期 · 例")}</div>
    <dl>{metrics.map(({name, counts},i)=>
      <div key={name}>
        <dt>{labels[i]}</dt>
        <dd>{numbers.format(counts.reduce((a,b)=>a+b,0))}</dd>
      </div>
    )}</dl>
    <div className="mp-months" aria-hidden="true">
      {[t("10월","Oct","10月","10月"),t("11월","Nov","11月","11月"),t("12월","Dec","12月","12月")].map((month,i)=>
        <div key={month}>
          <div>{metrics.map(({name,counts})=>
            <i key={name} style={{height:(counts[i] ?? 0)/Math.max(...counts)*100+"%"}}/>
          )}</div>
          {month}
        </div>)}
    </div>
  </div>;
}

export function ReportPreview({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const [index, show] = useState(2);
  const sheet = sheets[index] ?? sheets[2];
  const quarter = index === 2;
  const tabs = [
    t("참가자 명단","Participants","参加者","名簿"),
    t("연령·성별","Age & sex","年龄与性别","年齢・性別"),
    t("분기 실적","Quarter","季度","四半期"),
  ];
  return <div className="mp-report" data-format="Excel">
    <div className="mp-dossier" role="group" aria-label={t("Excel 실적 보고서 예시","Excel report example","Excel 报表示例","Excel 報告書の例")}>
      <Ribbon title={sheet.title} quarter={quarter}/>
      <div className="mp-paper" data-sheet={index} key={index}>
        <table aria-label={sheet.title}>
          <colgroup>
            <col style={{width:"5%"}}/>
            {sheet.widths.map((width,i)=><col key={i} style={{width:width*.95+"%"}}/>)}
          </colgroup>
          <thead>
            <tr className="mp-column-letters" aria-hidden>
              <td/>{sheet.columns.map((_,i)=><td key={i}>{String.fromCharCode(65+i)}</td>)}
            </tr>
            <tr className="mp-sheet-title"><td aria-hidden>1</td><th colSpan={sheet.columns.length}>{sheet.title}</th></tr>
            <tr className="mp-column-names"><td aria-hidden>2</td>{sheet.columns.map(col=><th key={col} scope="col">{col}</th>)}</tr>
          </thead>
          <tbody>{sheet.rows.map((row,i)=><tr key={i}>
            <td aria-hidden>{i+3}</td>
            {row.map((cell,j)=><td key={j}>{cell}</td>)}
          </tr>)}</tbody>
          {quarter && <tfoot aria-hidden>
            {[7,8,9].map(n=><tr key={n}>
              <td aria-hidden>{n}</td>{sheet.columns.map(column=><td key={column}/>)}
            </tr>)}
          </tfoot>}
        </table>
        <div className="mp-sheet-note">
          <span>{quarter?"단위　건 · 명":"남 "+male+"명　여 "+(total-male)+"명　총 "+total+"명"}</span>
          <span>{index===0?"개인정보 가림 처리":"청소년센터"}</span>
        </div>
      </div>
      <div className="mp-sheet-tabs" role="group" aria-label={t("워크시트 선택","Select sheet","选择页面","ページ選択")}>
        {tabs.map((name,i)=><button key={name} type="button" aria-pressed={index===i} onClick={()=>show(i)}>{name}</button>)}
        <small>{t("예시","Sample","示例","例")}</small>
      </div>
    </div>
  </div>;
}
