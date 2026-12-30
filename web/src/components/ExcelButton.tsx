import { useState } from "react";
import { errorText, exportSheet } from "@/lib/api";
import { can } from "@/lib/features";
import type { Context } from "@/lib/types";
import "./excel-button.css";

type Selected = "sites"|"devices"|"resources"|"events"|"usage"|"blocks"|"responses";
type ExcelProps = {name:string; disabled?:boolean; selectionLabel?:string} & (
  | {ctx:Context;path:string}
  | {area:"platform";path:string}
  | {ctx:Context;group:Selected;rows?:ReadonlyArray<{id:string}>;site?:string;day?:string}
);

export function ExcelLabel() {
  return <><span className="excel-mark" aria-hidden="true"/>Excel</>;
}

export function canExport(ctx:Context) {
  return ctx.session.role!=="auditor" && can(ctx.session,"xlsx");
}

export function ExcelButton(props:ExcelProps) {
  const [busy,pending]=useState(false);
  const [error,fail]=useState("");
  if("ctx" in props&&!canExport(props.ctx))return null;
  const disabled=props.disabled||("group" in props&&!props.rows?.length);
  async function download(){
    if(busy||disabled)return;
    pending(true);
    fail("");
    try{
      const name="MovePass-"+props.name+".xlsx";
      if("group" in props){
        const selected=props.rows??[];
        if(selected.length>10000)throw new Error("검색 조건을 좁혀 10,000건 이하로 내려받으세요.");
        await exportSheet("/exports/"+props.group+".xlsx",name,{
          csrf:props.ctx.session.csrf,
          selection:{ids:selected.map(row=>row.id),site_id:props.site||props.ctx.site||undefined,day:props.day},
        });
      }else{
        await exportSheet(props.path,name,{area:"area" in props?props.area:"admin"});
      }
    }catch(e){fail(errorText(e));}finally{pending(false);}
  }
  return <>
    <button type="button" className="btn excel-button" disabled={disabled||busy} aria-busy={busy}
      title={props.name+" Excel 다운로드"} onClick={download}>
      <ExcelLabel/>{props.selectionLabel && <span className="excel-selection">{props.selectionLabel}</span>}{busy&&<span role="status" className="sr-only">준비 중</span>}
    </button>
    {error&&<span className="excel-error" role="alert">{error}</span>}
  </>;
}
