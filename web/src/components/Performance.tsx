import { useState } from "react";
import { ExcelLabel } from "./ExcelButton";
import { Download, FileText } from "lucide-react";
import { errorText, exportSheet, localDate, query, useResource } from "@/lib/api";
import { can } from "@/lib/features";
import type { Context } from "@/lib/types";
import { Picker } from "./Picker";
import { Loading } from "./Shared";

interface PerformanceReport {
  organization:string;
  site:string;
  period:string;
  months:number[];
  rows:{name:string;unit:string;values:number[];total:number}[];
  notes:string[];
  generated:string;
}

export function Performance({ctx}:{ctx:Context}) {
  const [today]=useState(()=>localDate(Date.now()/1000));
  const current=Number(today.slice(0,4));
  const [year,setYear]=useState(String(current));
  const [quarter,setQuarter]=useState(String(Math.ceil(Number(today.slice(5,7))/3)));
  const [error,fail]=useState("");
  const [busy,pending]=useState(false);
  const path="/performance"+query({site_id:ctx.site,year,quarter});
  const {data,error:problem}=useResource<PerformanceReport>(path,ctx.revision);
  async function download(output:"excel"|"pdf"){
    pending(true);fail("");
    try{await exportSheet(path+"&output="+output,"MVPASS-운영실적-"+year+"-"+quarter+"분기."+(output==="pdf"?"pdf":"xlsx"));}
    catch(err){fail(errorText(err));}finally{pending(false);}
  }
  return <section className="surface performance">
    <div className="toolbar">
      <div className="actions">
        <Picker label="실적 연도" value={year} onChange={setYear}
          options={Array.from({length:current-1999},(_,i)=>({value:String(current-i),label:current-i+"년"}))}/>
        <Picker label="실적 분기" value={quarter} onChange={setQuarter}
          options={[1,2,3,4].map(n=>({value:String(n),label:n+"분기"}))}/>
      </div>
      {ctx.session.role!=="auditor"&&<div className="actions wrap export-actions">
        {can(ctx.session,"report_excel")&&<button className="btn excel-button" title="운영실적 Excel 다운로드" disabled={!data||busy} onClick={()=>download("excel")}><ExcelLabel/></button>}
        {can(ctx.session,"report_pdf")&&<button className="btn" disabled={!data||busy} onClick={()=>download("pdf")}><FileText/>PDF 저장<Download/></button>}
      </div>}
    </div>
    {error&&<p className="notice error" role="alert">{error}</p>}
    {!data?<Loading shape="report" error={problem}/>:<article>
      <h2>{data.period} 운영 실적</h2>
      <p className="caption">{data.organization} · {data.site}</p>
      <div className="table-scroll" role="region" tabIndex={0} aria-label="월별 운영 실적"><table>
        <thead><tr><th scope="col">구분</th><th scope="col">단위</th>
        {data.months.map(m=><th key={m} scope="col">{m}월</th>)}<th scope="col">합계</th></tr></thead>
        <tbody>{data.rows.map(row=><tr key={row.name}>
          <th scope="row">{row.name}</th><td>{row.unit}</td>
          {row.values.map((n,i)=><td key={i}>{n.toLocaleString("ko-KR")}</td>)}
          <td><strong>{row.total.toLocaleString("ko-KR")}</strong></td>
        </tr>)}</tbody>
      </table></div>
      {data.notes.map(note=><p className="caption" key={note}>{note}</p>)}
    </article>}
  </section>;
}
