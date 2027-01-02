import { useState, type KeyboardEvent, type ReactNode } from "react";
import { ChartColumn, Table2 } from "lucide-react";
import type { Summary } from "@/lib/types";
import "./activity.css";

type Point = { label: string; tick: string; values: number[]; priorLabel?: string };
type Comparison = { values: number[]; axis: "날짜" | "요일" | "시간대" };
type Graph = {
  title: string;
  points: Point[];
  series: string[];
  unit: "건" | "곳";
  hourly?: boolean;
  controls?: ReactNode;
  summary?: ReactNode;
  comparison?: Comparison;
  customComparison?: boolean;
  onPoint?: (index:number)=>void;
};

const format = (n: number) => n.toLocaleString("ko-KR");
const color = (index: number) => index === 0 ? "var(--color-sea)" : "#138575";

// Small counts need whole-number ticks too. A single visit uses the full scale.
function scale(high: number) {
  const base = 10 ** Math.floor(Math.log10(Math.max(1, high / 4)));
  const step = [1, 2, 3, 4, 5, 8, 10].map(k => k * base).find(n => n >= high / 4) ?? base * 10;
  const count = Math.max(1, Math.ceil(high / step));
  return { limit: step * count, ticks: Array.from({ length: count + 1 }, (_, n) => n * step) };
}

function move(event: KeyboardEvent<HTMLButtonElement>, index: number, size: number) {
  const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: size - 1 }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  const cell = event.currentTarget.parentElement?.children[Math.max(0, Math.min(size - 1, target))];
  if (cell instanceof HTMLButtonElement) cell.focus({ preventScroll: true });
}

export function ActivityChart({ title, points, series, unit, hourly, comparison, customComparison, onPoint, controls, summary }: Graph) {
  const compareLabel=customComparison?"비교 기간":"직전 기간";
  const [table, setTable] = useState(false);
  const [compare, setCompare] = useState(true);
  const prior = compare ? comparison?.values : undefined;
  const shortRange = comparison?.axis === "날짜" && points.length <= 14;
  const bars = hourly || !!(comparison && comparison.axis !== "날짜") || shortRange;
  const [hidden, hide] = useState<number>();
  const [active, inspect] = useState<number>();
  const [cursor, focus] = useState<number>();
  const columns = series.map((_, i) => i).filter(i => i !== hidden);
  const totals = points.map(p => columns.reduce((sum, i) => sum + (p.values[i] ?? 0), 0));
  const high = Math.max(...totals);
  const timed = hourly || comparison?.axis === "시간대";
  const sparse = timed && totals.filter((n, i) => n > 0 || (prior?.[i] ?? 0) > 0).length <= 4;
  const pairedBars = bars && !shortRange && prior?.some(n => n > 0);
  const peak = totals.indexOf(high);
  const sum = totals.reduce((s, n) => s + n, 0);
  const largest = Math.max(high, ...(prior ?? []));
  const { limit, ticks } = scale(largest);
  const step = timed ? 3 : Math.ceil(points.length / 8);
  const selected = active === undefined ? null : points[active];
  const target = cursor !== undefined && cursor < points.length ? cursor : peak;
  const x = (i: number) => (i + 0.5) / points.length * 100;
  const y = (n: number) => n / limit * 100;
  const line = (values: number[]) => values.map((n, i) => x(i) + "," + (100 - y(n))).join(" ");
  const message = (p: Point, index: number) => [
    p.label, ...columns.map(i => series[i] + " " + format(p.values[i] ?? 0) + unit),
    ...(prior ? [(customComparison?"비교 ":"직전 ") + (p.priorLabel ?? "") + " " + format(prior[index] ?? 0) + unit] : []),
  ].join(", ");
  return <section className="surface usage-graph" aria-label={title} data-hourly={timed} data-bars={bars} data-short-range={shortRange} data-sparse={sparse}>
    <header>
      <div>
        <h2>{title}</h2>
        <p>{!comparison && <>{hourly ? "오늘" : "기간 합계"} <b>{format(sum)}{unit}</b></>}
          {high > 0 && <span>최다 {points[peak]?.label} · {format(high)}{unit}</span>}
        </p>
      </div>
      {controls}
      <button type="button" className="usage-switch" onClick={() => { setTable(!table); inspect(undefined); }}>
        {table ? <ChartColumn aria-hidden/> : <Table2 aria-hidden/>}{table ? "그래프" : "표로 보기"}
      </button>
    </header>
    {comparison && <div className="usage-compare">
      <span>조회 기간 <b>{format(sum)}{unit}</b></span>
      <button type="button" aria-pressed={compare} aria-label={customComparison?"지정 기간 비교":"직전 기간 비교"} onClick={() => setCompare(!compare)}>
        {compareLabel} <b>{format(comparison.values.reduce((a, b) => a + b, 0))}{unit}</b>
      </button>
    </div>}
    {series.length > 1 && <div role="group" aria-label="표시 항목" className="usage-series">
      {series.map((name, i) => <button key={name} type="button" aria-pressed={i !== hidden}
        onClick={() => hide(hidden === i ? undefined : i)}>
        <i style={{ background: color(i) }}/>{name}
        <b>{format(points.reduce((n, row) => n + (row.values[i] ?? 0), 0))}{unit}</b>
      </button>)}
    </div>}
    {table ? <div className="usage-values" role="region" tabIndex={0} aria-label={title + " 표"}>
      <table><thead><tr><th scope="col">{hourly ? "시간대" : comparison?.axis ?? "날짜"}</th>
        {columns.map(i => <th key={i} scope="col">{comparison ? "조회 기간" : series[i]}</th>)}
        {prior && <th scope="col">{compareLabel}</th>}
        {columns.length > 1 && <th scope="col">합계</th>}</tr></thead>
        <tbody>{points.map((p, index) => <tr key={p.label}><th scope="row">{p.label}</th>
          {columns.map(i => <td key={i}>{onPoint && (p.values[i]??0)>0?
            <button className="insight-link" type="button" onClick={()=>onPoint(index)}
              aria-label={p.label+" 원본 보기"}>{format(p.values[i]??0)}{unit}</button>:
            <>{format(p.values[i]??0)}{unit}</>}</td>)}
          {prior && <td>{p.priorLabel && <span className="usage-prior-date">{p.priorLabel}</span>}
            {format(prior[index] ?? 0)}{unit}</td>}
          {columns.length > 1 && <td>{format(totals[index] ?? 0)}{unit}</td>}</tr>)}</tbody>
      </table>
    </div> : !largest ? <div className="usage-none"><ChartColumn aria-hidden/>
      <span>{hourly ? "선택한 항목의 이용 기록이 없습니다." : "선택한 기간에 집계된 기록이 없습니다."}</span></div>
      : <div className="usage-stage" data-more={limit >= 1000}>
        <div className="usage-drawing">
          <div aria-hidden className="usage-rules">{ticks.map(n =>
            <span key={n} style={{ bottom: y(n) + "%" }}><i>{format(n)}</i></span>)}</div>
          {(!bars || (shortRange && prior)) && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="usage-line">
            {!bars && <polygon points={x(0) + ",100 " + line(totals) + " " + x(points.length - 1) + ",100"}/>}
            {prior && <polyline className="usage-prior-line" points={line(prior)} vectorEffect="non-scaling-stroke"/>}
            {!bars && <polyline points={line(totals)} vectorEffect="non-scaling-stroke"/>}
          </svg>}
          <div className="usage-hits" role="group" aria-label={title + " · 좌우 방향키로 이동"}
            onPointerLeave={() => inspect(undefined)} onBlur={() => inspect(undefined)}>
            {points.map((p, index) => {
              const value = totals[index] ?? 0;
              return <button type="button" key={p.label} aria-label={message(p, index)} tabIndex={index === target ? 0 : -1}
                onPointerEnter={() => inspect(index)} data-inspecting={active === index}
                onFocus={() => { focus(index); inspect(index); }} aria-haspopup={onPoint && value?"dialog":undefined}
                onClick={() => {inspect(index); if(value)onPoint?.(index);}}
                onKeyDown={event => event.key === "Escape" ? inspect(undefined) : move(event, index, points.length)}>
                {pairedBars && prior && <span aria-hidden className="usage-prior-bar" style={{ height: y(prior[index] ?? 0) + "%" }}/>}
                {bars ? <span className="usage-bar" style={{ height: y(value) + "%" }}>
                  {columns.map(i => <i key={i} style={{ background: color(i), flexGrow: p.values[i] ?? 0 }}/>)}
                </span> : <i className="usage-dot" style={{ bottom: y(value) + "%" }}/>}
                {index === peak && high > 0 && !selected && <b aria-hidden className="usage-peak" style={{ bottom: y(value) + "%" }}>{format(value)}</b>}
              </button>;
            })}
          </div>
          <div className="usage-axis" aria-hidden>{points.map((p, i) =>
            i % step === 0 && <span key={i} data-minor={i % (step * 2) !== 0} style={{ left: x(i) + "%" }}>{p.tick}</span>)}</div>
          {selected && <div aria-hidden className="usage-tip" style={{ left: "clamp(0px, " + x(active ?? 0) + "% - 80px, 100% - 160px)" }}>
            <strong>{selected.label}</strong>
            {columns.map(i => <div key={i}><i style={{ background: color(i) }}/>{comparison ? "조회 기간" : series[i]}
              <b>{format(selected.values[i] ?? 0)}{unit}</b></div>)}
            {prior && active !== undefined && <div><i className="usage-prior-key"/>{selected.priorLabel ?? compareLabel}
              <b>{format(prior[active] ?? 0)}{unit}</b></div>}
          </div>}
        </div>
      </div>}
    {summary}
    <footer>한국 시간 기준 · 단위 {unit}</footer>
  </section>;
}

export function HourlyActivity({ data, attendance, reservations }: {
  data: Summary; attendance: boolean; reservations: boolean;
}) {
  const series = [...(attendance ? ["출석"] : []), ...(reservations ? ["예약 이용"] : [])];
  const byHour = new Map(data.visit_hours.map(item => [item.hour, item]));
  const points = Array.from({ length: 24 }, (_, hour) => {
    const item = byHour.get(hour);
    const time = String(hour).padStart(2, "0");
    const values = [...(attendance ? [item?.attendance ?? 0] : []), ...(reservations ? [item?.redeemed ?? 0] : [])];
    return { label: time + ":00–" + time + ":59", tick: time + "시", values };
  });
  return <ActivityChart key={series.join()} title="시간대별 이용 현황" series={series} points={points} hourly unit="건"/>;
}
