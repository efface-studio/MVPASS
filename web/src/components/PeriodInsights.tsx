import { useState } from "react";
import { ChartNoAxesCombined, LayoutDashboard } from "lucide-react";
import type { Context } from "@/lib/types";
import { InsightRange, type Range } from "./InsightRange";
import { InsightRecords, useInsightRecords, type Inspect } from "./InsightRecords";
import { ExcelButton } from "./ExcelButton";
import { koreanTime, localDate, query, stamp, useResource } from "@/lib/api";
import { ActivityChart } from "./ActivityChart";
import { Loading } from "./Shared";
import "./insights.css";

type Unit = "건" | "곳";
type Metric = { key: string; label: string; unit: Unit };
type Breakdown = { key: string; label: string; unit: Unit; names: Record<string, string> };
type Counts = Record<string, number>;
type Period = {
  start: string;
  as_of: number;
  snapshot: number;
  prior_start: string;
  prior_as_of: number;
  partial: boolean;
  daily: Counts[];
  previous: Counts;
  prior_daily?: Counts[];
  hours?: Counts[];
  prior_hours?: Counts[];
  sites?: { name: string; current: Counts; previous: Counts }[];
  groups: Record<string, Counts>;
};
type Props = {
  revision: number;
  site?: string;
  platform?: boolean;
  ctx?:Context;
  metrics: Metric[];
  breakdowns: Breakdown[];
};

const number = (value: number) => value.toLocaleString("ko-KR");
const shortDate = (iso: string) => iso.slice(5, 10).replace("-", ".");

function dateRange(from: string, to: string) {
  const start = from.slice(0, 10).replaceAll("-", ".");
  const end = from.slice(0, 4) === to.slice(0, 4) ? shortDate(to) : to.slice(0, 10).replaceAll("-", ".");
  return start + " – " + end;
}

export function DashboardViews({ active, onChange, platform }: {
  active: boolean;
  onChange: (show: boolean) => void;
  platform?: boolean;
}) {
  return <div className="dashboard-views" role="group" aria-label="홈 보기">
    <button type="button" aria-pressed={!active} onClick={() => onChange(false)}>
      <LayoutDashboard aria-hidden/>{platform ? "운영 현황" : "오늘 현황"}
    </button>
    <button type="button" aria-pressed={active} onClick={() => onChange(true)}>
      <ChartNoAxesCombined aria-hidden/>기간별 통계
    </button>
  </div>;
}

function Distribution({ spec, values, inspect }: { spec: Breakdown; values?: Counts; inspect?:Inspect }) {
  const entries = Object.entries(values ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  return <section className="surface insight-breakdown">
    <header><h2>{spec.label}</h2><span>전체 {number(total)}{spec.unit}</span></header>
    {!total ? <p>이 기간에 집계된 기록이 없습니다.</p> :
      <ol>{entries.map(([key, n]) => <li key={key}>
        <span>{spec.names[key] ?? "기타"}</span>
        <strong>{inspect?<button type="button" className="insight-link" aria-label={(spec.names[key]??key)+" 원본 보기"}
          onClick={()=>inspect({metric:spec.key,segment:key,count:n,label:spec.label+" · "+(spec.names[key]??key)})}>{number(n)}{spec.unit}</button>
          :<>{number(n)}{spec.unit}</>}</strong><span>{(n / total * 100).toFixed(1)}%</span>
        <div aria-hidden><i style={{ width: n / total * 100 + "%" }}/></div>
      </li>)}</ol>}
  </section>;
}

const intervals = { 날짜: "일별 추이", 요일: "요일별 분포", 시간대: "시간대별 분포" } as const;
type Interval = keyof typeof intervals;
const weekdays = ["월", "화", "수", "목", "금", "토", "일"];
const axes = {날짜:"day",요일:"weekday",시간대:"hour"} as const;
const daySeconds = 86400;

function byWeekday(start: number, rows: Counts[], key: string) {
  const first = (new Date(localDate(start).slice(0, 10)).getUTCDay() + 6) % 7;
  const totals = weekdays.map(() => 0);
  rows.forEach((row, i) => {
    const index = (first + i) % 7;
    totals[index] = (totals[index] ?? 0) + (row[key] ?? 0);
  });
  return totals;
}

function activity(data: Period, key: string, axis: Interval, start: number) {
  const prior = koreanTime(data.prior_start+"T00:00");
  if (axis === "시간대" && data.hours) {
    return {
      points: data.hours.map((row, i) => {
        const time = String(i).padStart(2, "0");
        return { label: time + ":00–" + time + ":59", tick: time + "시", values: [row[key] ?? 0] };
      }),
      comparison: { axis, values: (data.prior_hours ?? []).map(row => row[key] ?? 0) },
    };
  }
  if (axis === "요일") {
    const totals = byWeekday(start, data.daily, key);
    return {
      points: weekdays.map((name, i) => ({ label: name + "요일", tick: name, values: [totals[i] ?? 0] })),
      comparison: { axis, values: byWeekday(prior, data.prior_daily ?? [], key) },
    };
  }
  return {
    points: data.daily.map((row, day) => {
      const date = localDate(start + day * daySeconds);
      const label = (data.daily.length>365?date.slice(0,4)+"년 ":"")+Number(date.slice(5, 7)) + "월 " + Number(date.slice(8, 10)) + "일";
      return { label, tick: shortDate(date), values: [row[key] ?? 0], priorLabel: shortDate(localDate(prior + day * daySeconds)) };
    }),
    comparison: data.prior_daily && { axis, values: data.prior_daily.map(row => row[key] ?? 0) },
  };
}

function SiteComparison({ sites, metric, inspect, custom }: {sites: Period["sites"]; metric: Metric; inspect?:Inspect; custom:boolean}) {
  const values = (sites ?? []).map(site => ({
    name: site.name, current: site.current[metric.key] ?? 0, previous: site.previous[metric.key] ?? 0,
  })).filter(site => site.current || site.previous).sort((a,b) => b.current - a.current || b.previous - a.previous);
  const total = values.reduce((sum, item) => sum + item.current, 0);
  if (!values.length) return null;
  return <section className="surface sites-comparison">
    <h2>사업장별 {metric.label}</h2>
    <div role="region" aria-label="사업장별 실적 비교" tabIndex={0}>
      <table>
        <thead><tr><th scope="col">사업장</th><th scope="col">조회 기간</th><th scope="col">{custom?"비교 기간":"직전 기간"}</th><th scope="col">비중</th></tr></thead>
        <tbody>{values.map(site => {
          const percentage = total ? site.current / total * 100 : 0;
          return <tr key={site.name}>
            <th scope="row">{site.name}</th><td>{inspect&&site.current?<button className="insight-link" type="button"
              aria-label={site.name+" "+metric.label+" 원본 보기"} onClick={()=>inspect({metric:metric.key,place:site.name,count:site.current,label:site.name+" · "+metric.label})}>
              {number(site.current)}{metric.unit}</button>:<strong>{number(site.current)}{metric.unit}</strong>}</td>
            <td>{number(site.previous)}{metric.unit}</td><td><span aria-hidden><i style={{width: percentage + "%"}}/></span>
              {total ? percentage.toFixed(1) + "%" : "—"}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

function PeriodDetails({ data, metrics, breakdowns, selected, select, axis, setAxis, inspect, custom }: Pick<Props, "metrics" | "breakdowns"> & {
  data: Period; selected: string; select: (key: string) => void;
  axis: Interval; setAxis: (axis: Interval) => void; inspect?:Inspect; custom:boolean;
}) {
  const current = metrics.find(item => item.key === selected) ?? metrics[0];
  if (!current) return null;
  const first = koreanTime(data.start + "T00:00");
  const graph = activity(data, current.key, axis, first);
  const counts = data.daily.map(row => row[current.key] ?? 0);
  const total = counts.reduce((acc, n) => acc + n, 0);
  const before = data.previous[current.key] ?? 0;
  const delta = before ? (total - before) * 100 / before : null;
  const hours = data.hours?.map(row => row[current.key] ?? 0) ?? [];
  const peak = hours.indexOf(Math.max(...hours));
  return <>
    <div className="insight-totals" role="group" aria-label="일별 추이 항목">
      {metrics.map(m => {
        const total = data.daily.reduce((sum, row) => sum + (row[m.key] ?? 0), 0);
        const change = total - (data.previous[m.key] ?? 0);
        return <button key={m.key} type="button" aria-pressed={m.key === current.key} onClick={() => select(m.key)}>
          <span>{m.label}</span><strong>{number(total)}<small>{m.unit}</small></strong>
          <span className="change">{custom?"비교 기간":"직전"} 대비 <b data-trend={Math.sign(change)}>
            {change === 0 ? "동일" : (change > 0 ? "+" : "−") + number(Math.abs(change)) + m.unit}
          </b></span>
        </button>;
      })}
    </div>
    <div className="insight-body">
      <ActivityChart title={current.label + " " + intervals[axis]} key={current.key + axis + data.daily.length}
        controls={data.hours && <div className="trend-tools">
          <div role="group" aria-label="통계 구분">
            {(["날짜", "요일", "시간대"] as const).map(key =>
              <button key={key} type="button" aria-pressed={key === axis} onClick={() => setAxis(key)}>
                {key === "날짜" ? "일별" : key + "별"}
              </button>)}
          </div>
        </div>}
        summary={
          <dl className="trend-facts">
            <div><dt>하루 평균</dt><dd>{(total / counts.length).toLocaleString("ko-KR", {maximumFractionDigits:1})}{current.unit}</dd></div>
            <div><dt>기록이 있는 날</dt><dd>{counts.filter(n => n > 0).length}일</dd></div>
            <div><dt>가장 많은 시간</dt><dd>{peak >= 0 && total ? peak + ":00–" + peak + ":59" : "—"}</dd></div>
            <div><dt>증감률</dt><dd>{delta === null ? (custom?"비교 0":"직전 0") + current.unit : (delta > 0 ? "+" : "") + delta.toFixed(1) + "%"}</dd></div>
          </dl>
        }
        series={[current.label]} unit={current.unit} {...graph} customComparison={custom}
        onPoint={inspect?index=>{
          const point=graph.points[index];
          if(point)inspect({metric:current.key,point:index,axis:axes[axis],count:point.values[0]??0,
            label:current.label+" · "+point.label});
        }:undefined}/>
      <p className="period-note">비교 기간 {dateRange(data.prior_start,localDate(data.prior_as_of))}
        {data.partial&&" · "+stamp(data.prior_as_of,false)+"까지"}
        {inspect&&total>0&&" · 그래프나 표의 수치를 누르면 원본을 볼 수 있습니다."}
        {axis === "요일" && " · 같은 요일의 기록을 합산합니다."}</p>
      <SiteComparison sites={data.sites} metric={current} inspect={inspect} custom={custom}/>
      <div className="insight-groups">
        {breakdowns.map(group => <Distribution key={group.key} inspect={inspect} spec={group} values={data.groups[group.key]}/>)}
      </div>
    </div>
  </>;
}

export function PeriodInsights({ctx,platform,site,revision,metrics,breakdowns}:Props){
  const [range,select]=useState<Range>({mode:7});
  const [selected,choose]=useState("");
  const [axis,setAxis]=useState<Interval>("날짜");
  const {choice,open,close}=useInsightRecords();
  const base=platform?"/overview/trends":"/dashboard/trends";
  const {mode,...window}=range;
  const path=base+query({...window,days:typeof mode==="number"?mode:undefined,site_id:site});
  const {data,error}=useResource<Period>(path,revision,60000,platform?"platform":"admin");
  const dates=data?{start:data.start,end:localDate(data.as_of).slice(0,10),compare:data.prior_start,snapshot:data.snapshot}:undefined;
  const metric=metrics.find(m=>m.key===selected)??metrics[0];
  const inspect:Inspect|undefined=dates&&(platform||ctx&&ctx.session.role!=="auditor")?
    item=>open({...item,...dates}):undefined;
  const file=base+query({...dates,site_id:site,metric:metric?.key,axis:axes[axis],excel:"true"});
  const name=(platform?"운영":"기관")+"통계"+(dates?"-"+dates.start+"-"+dates.end:"");
  return <section className="period-insights" aria-label="기간별 통계">
    <header>
      <div>
        <h2>{platform?"기관 등록과 도입 문의":"이용 실적"}</h2>
        <p>{data&&<>{dateRange(data.start,localDate(data.as_of))}
          {data.partial?" · 오늘 "+stamp(data.as_of,false)+"까지 집계":" · 하루 전체"}</>}</p>
      </div>
      <div className="insight-actions">
        <InsightRange value={range} onChange={select}/>
        {platform?<ExcelButton area="platform" name={name} path={file} disabled={!data}/>
          :ctx&&<ExcelButton ctx={ctx} name={name} path={file} disabled={!data}/>}
      </div>
    </header>
    {data?<PeriodDetails data={data} metrics={metrics} breakdowns={breakdowns} selected={selected} select={choose}
      custom={!!range.compare} inspect={inspect} axis={axis} setAxis={setAxis}/>:<Loading shape="report" error={error}/>}
    {choice&&<InsightRecords base={base} platform={platform} site={site} revision={revision}
      selection={choice} close={close}/>}
  </section>;
}
