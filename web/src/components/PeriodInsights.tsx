import { useState } from "react";
import { ChartNoAxesCombined, LayoutDashboard } from "lucide-react";
import { koreanTime, localDate, query, useResource } from "@/lib/api";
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
  daily: Counts[];
  previous: Counts;
  groups: Record<string, Counts>;
};
type Props = {
  revision: number;
  site?: string;
  platform?: boolean;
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

function Distribution({ spec, values }: { spec: Breakdown; values?: Counts }) {
  const entries = Object.entries(values ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  return <section className="surface insight-breakdown">
    <header><h2>{spec.label}</h2><span>전체 {number(total)}{spec.unit}</span></header>
    {!total ? <p>이 기간에 집계된 기록이 없습니다.</p> :
      <ol>{entries.map(([key, n]) => <li key={key}>
        <span>{spec.names[key] ?? "기타"}</span>
        <strong>{number(n)}{spec.unit}</strong><span>{(n / total * 100).toFixed(1)}%</span>
        <div aria-hidden><i style={{ width: n / total * 100 + "%" }}/></div>
      </li>)}</ol>}
  </section>;
}

function PeriodDetails({ data, metrics, breakdowns, selected, select }: Pick<Props, "metrics" | "breakdowns"> & {
  data: Period; selected: string; select: (key: string) => void;
}) {
  const current = metrics.find(item => item.key === selected) ?? metrics[0];
  if (!current) return null;
  const first = koreanTime(data.start + "T00:00");
  const points = data.daily.map((row, day) => {
    const date = localDate(first + day * 86400);
    const label = Number(date.slice(5, 7)) + "월 " + Number(date.slice(8, 10)) + "일";
    return { label, tick: shortDate(date), values: [row[current.key] ?? 0] };
  });
  const previous = data.daily.length * 86400;
  return <>
    <div className="insight-totals" role="group" aria-label="일별 추이 항목">
      {metrics.map(m => {
        const total = data.daily.reduce((sum, row) => sum + (row[m.key] ?? 0), 0);
        const change = total - (data.previous[m.key] ?? 0);
        return <button key={m.key} type="button" aria-pressed={m.key === current.key} onClick={() => select(m.key)}>
          <span>{m.label}</span><strong>{number(total)}<small>{m.unit}</small></strong>
          <span className="change">직전 대비 <b data-trend={Math.sign(change)}>
            {change === 0 ? "동일" : (change > 0 ? "+" : "−") + number(Math.abs(change)) + m.unit}
          </b></span>
        </button>;
      })}
    </div>
    <div className="insight-body">
      <ActivityChart title={current.label + " 일별 추이"} key={current.key} series={[current.label]} unit={current.unit} points={points}/>
      <div className="insight-groups">
        {breakdowns.map(group => <Distribution key={group.key} spec={group} values={data.groups[group.key]}/>)}
      </div>
    </div>
    <p className="period-note">비교 기간 {dateRange(localDate(first - previous), localDate(data.as_of - previous))} · {localDate(data.as_of).slice(11)} 기준</p>
  </>;
}

export function PeriodInsights({ platform, site, revision, metrics, breakdowns }: Props) {
  const [days, select] = useState(7);
  const [selected, choose] = useState("");
  const path = (platform ? "/overview/trends" : "/dashboard/trends") + query({ days, site_id: site });
  const { data, error } = useResource<Period>(path, revision, 60000, platform ? "platform" : "admin");
  return <section className="period-insights" aria-label="기간별 통계">
    <header>
      <div>
        <h2>{platform ? "기관 등록과 도입 문의" : "이용 실적"}</h2>
        {data && <p>{dateRange(data.start, localDate(data.as_of))} · {localDate(data.as_of).slice(11)} 기준</p>}
      </div>
      <div role="group" aria-label="조회 기간">
        {[7, 14, 30].map(n => <button type="button" key={n} aria-pressed={days === n} onClick={() => select(n)}>{n}일</button>)}
      </div>
    </header>
    {data ? <PeriodDetails data={data} metrics={metrics} breakdowns={breakdowns} selected={selected} select={choose}/> : <Loading shape="report" error={error}/>}
  </section>;
}
