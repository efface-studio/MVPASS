import { useEffect, useRef } from "react";

export function pickedQuery(ids:string[]) {
  return ids.map(id=>"&picked="+encodeURIComponent(id)).join("");
}

export function SelectPage({ total, selected, change }: { total:number; selected:number; change:(checked:boolean)=>void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = selected > 0 && selected < total;
  }, [selected, total]);
  return <input type="checkbox" className="row-select" ref={ref} aria-label="현재 페이지 전체 선택"
    checked={selected===total && total>0} onChange={event=>change(event.target.checked)}/>;
}
