import {
  useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode,
} from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown, X } from "lucide-react";
import { Picker } from "../Picker";
import { ExcelButton } from "../ExcelButton";
import { Empty, Loading, Modal, Pager } from "../Shared";
import { DensityButton, useDetailPanel } from "./WorkspaceFrame";

type Sort = { key:string; descending:boolean };
type Identified = {id:string};
export type Column<T> = {
  key:string; title:string; width?:string; render:(row:T)=>ReactNode;
};
type Selection = { scope:string; ids:string[] };
const perPage = 25;

export function useGridOrder(initial?: Sort) {
  const [order, set] = useState(initial);
  return {
    order,
    query: { sort:order?.key, descending:order && String(order.descending) },
    choose(key:string) {
      set({key, descending:order?.key === key ? !order.descending : false});
    },
  };
}

interface GridProps<T extends Identified> {
  title: string; unit: string; details: string; label: (row:T)=>string;
  columns: Column<T>[]; grid: ReturnType<typeof useGridOrder>;
  list?: {items:T[]; total:number}; all?: number; error?:string;
  page:number; move:(page:number)=>void; scope:string; filters:ReactNode;
  file?:string; sheet?:string; empty:ReactNode; inspect:(row:T)=>ReactNode;
  open?:(row:T)=>void; className?:string;
}

function SelectPage({ total, selected, change }: { total:number; selected:number; change:(checked:boolean)=>void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = selected > 0 && selected < total;
  }, [selected, total]);
  return <input type="checkbox" ref={ref} aria-label="현재 페이지 전체 선택"
    checked={selected===total && total>0} onChange={event=>change(event.target.checked)}/>;
}

function Divider({ set }: {set:(width:number | undefined)=>void}) {
  const drag = useRef<{x:number; width:number; id:number} | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [width, measure] = useState(0);
  const min = 250;
  const max = 460;
  useEffect(() => {
    const target = ref.current?.nextElementSibling;
    if (!target) return;
    const observer = new ResizeObserver(() => measure(Math.round(target.getBoundingClientRect().width)));
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  function resize(value:number) { set(Math.max(min,Math.min(max,Math.round(value)))); }
  function move(event:PointerEvent) {
    if (drag.current?.id === event.pointerId) resize(drag.current.width+drag.current.x-event.clientX);
  }
  return <div className="desk-divider" ref={ref} tabIndex={0} role="separator" aria-orientation="vertical"
    aria-label="상세 너비 조절" aria-valuemin={min} aria-valuemax={max} aria-valuenow={width || min}
    title="드래그 또는 좌우 방향키로 조절 · 두 번 클릭으로 원래 너비"
    onPointerDown={e=>{
      if (!e.isPrimary || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current={x:e.clientX,width,id:e.pointerId};
    }}
    onPointerMove={move} onPointerUp={move} onLostPointerCapture={()=>{drag.current=null;}}
    onDoubleClick={()=>set(undefined)}
    onKeyDown={event=>{
      if (event.key === "ArrowRight") resize(width-12);
      else if(event.key === "ArrowLeft") resize(width+12);
      else if(event.key === "Enter") set(undefined);
      else if(event.key === "Home") resize(min);
      else if(event.key === "End") resize(max);
      else return;
      event.preventDefault();
    }}/>;
}

export function RecordGrid<T extends Identified>(props:GridProps<T>) {
  const {title,details,columns,grid,list,scope,label,inspect,open,page,move} = props;
  const heading = useId();
  const [inline, dock] = useState(true);
  const {panel,setPanel} = useDetailPanel(inline && !!list?.items.length);
  const [width,resize] = useState<number>();
  const [focus,pick] = useState<string>();
  const [dialog,show] = useState<string>();
  const [selection,select] = useState<Selection>({scope,ids:[]});
  const root = useRef<HTMLElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const items = list?.items;
  const selected = items?.find(row=>row.id===focus) ?? items?.[0];
  // A selection belongs to one specific page and filter, even if the user later returns.
  if (selection.scope!==scope) {
    select({scope,ids:[]});
    pick(undefined);
    show(undefined);
  }
  const checked = items?.filter(row=>selection.ids.includes(row.id)).map(row=>row.id) ?? [];
  const preview = items?.find(row=>row.id===dialog);
  const split = inline && panel && !!selected;
  const style:CSSProperties & {"--panel-width"?:string} = {"--panel-width":width ? width+"px" : undefined};
  const onScreen = checked.length>0;
  const exportPath = props.sheet && (props.sheet + checked.map(id=>"&picked="+encodeURIComponent(id)).join(""));
  function choose(row:T) {
    pick(row.id);
    if (!inline) show(row.id);
    else setPanel(true);
  }
  useEffect(()=>{
    const target = root.current;
    if (!target) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) dock(entry.contentRect.width>=916);
    });
    observer.observe(target);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    const node = table.current;
    if (node?.parentElement) node.parentElement.scrollTop=0;
  },[scope]);
  useEffect(()=>{
    function key(event:KeyboardEvent) {
      if (!items?.length || !selected || event.defaultPrevented || event.isComposing ||
        event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        document.querySelector("dialog[open],.picker-layer") ||
        (event.target instanceof Element && event.target.closest("input,textarea,select,button,a,[role=separator],[contenteditable]"))) return;
      if (event.key === "Enter" && (event.target===document.body || table.current?.contains(event.target as Node))) {
        event.preventDefault();
        if (open) open(selected); else choose(selected);
      } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        const index = Math.max(0,Math.min(items.length-1,items.indexOf(selected)+(event.key==="ArrowUp"?-1:1)));
        const next = items[index];
        if (next) {
          pick(next.id);
          const row=table.current?.tBodies[0]?.rows[index];
          row?.focus({preventScroll:true});
          row?.scrollIntoView({block:"nearest",inline:"nearest"});
        }
      }
    }
    document.addEventListener("keydown",key);
    return ()=>document.removeEventListener("keydown",key);
  });
  return <section ref={root} aria-labelledby={heading} className={"desk-records "+(props.className??"")}
    data-split={split} style={style}>
    <div className="desk-matrix">
      <div className="desk-cap">
        <h2 id={heading}>{title}</h2>
        {list && <span role="status">{list.total.toLocaleString()}{props.unit}</span>}
        {onScreen && <button type="button" className="desk-clear" onClick={()=>select({scope,ids:[]})}>
          {checked.length}개 선택 해제 <X size={13}/></button>}
      </div>
      <div className="desk-filters">
        {props.filters}
        {props.file && exportPath && <div className="desk-save">
          <ExcelButton name={props.file+(onScreen?" 선택 항목":"")} path={exportPath} area="platform" disabled={!items?.length}/>
        </div>}
      </div>
      {!list ? <Loading shape="table" error={props.error}/> : !items?.length ? <Empty>{props.empty}</Empty> :
      <div className="desk-scroll" role="region" aria-label={title+" 표"} tabIndex={0}>
        <div className="desk-mobile-order">
          {props.file && <label className="desk-select-visible">
            <SelectPage total={items.length} selected={checked.length}
              change={on=>select({scope,ids:on?items.map(row=>row.id):[]})}/>전체 선택
          </label>}
          <Picker label="정렬 기준" placeholder="정렬 기준" value={grid.order?.key??""}
            options={columns.map(({key,title})=>({value:key,label:title}))}
            onChange={key=>{if (key!==grid.order?.key) {grid.choose(key);move(0);}}}/>
          {grid.order && <button type="button" className="icon" aria-label={grid.order.descending?"오름차순으로 정렬":"내림차순으로 정렬"}
            onClick={()=>{if(grid.order) {grid.choose(grid.order.key);move(0);}}}>
            {grid.order.descending ? <ArrowDown/> : <ArrowUp/>}
          </button>}
        </div>
        <table className="desk-table" ref={table}>
          <thead><tr>
            {props.file && <th className="desk-check" scope="col">
              <SelectPage total={items.length} selected={checked.length} change={on=>select({scope,ids:on?items.map(row=>row.id):[]})}/>
            </th>}
            {columns.map(col=>{
              const sorted=grid.order?.key===col.key;
              const Icon=sorted ? grid.order?.descending ? ArrowDown : ArrowUp : ChevronsUpDown;
              return <th scope="col" key={col.key} style={{width:col.width}}
                aria-sort={sorted?(grid.order?.descending?"descending":"ascending"):undefined}>
                <button type="button" onClick={()=>{grid.choose(col.key);move(0);}}>
                  {col.title}<Icon size={13} aria-hidden/>
                </button>
              </th>;
            })}
          </tr></thead>
          <tbody>{items.map(row=>
            <tr key={row.id} tabIndex={selected?.id===row.id?0:-1}
              aria-selected={selected?.id===row.id} onClick={event=>{
                if (event.target instanceof Element && !event.target.closest("input,button,a,label") && !window.getSelection()?.toString()) choose(row);
              }}>
              {props.file && <td className="desk-check">
                <label><input type="checkbox" aria-label={label(row)+" 선택"} checked={checked.includes(row.id)}
                  onChange={event=>select({scope,ids:event.target.checked?[...checked,row.id]:checked.filter(id=>id!==row.id)})}/></label>
              </td>}
              {columns.map((column,i)=><td key={column.key} data-label={column.title}>
                {i===0?<button type="button" className="desk-pick" aria-label={label(row)+" 상세 보기"}
                  onClick={()=>choose(row)}>{column.render(row)}</button>:column.render(row)}
              </td>)}
            </tr>)}</tbody>
        </table>
      </div>}
      <div className="desk-grid-foot">
        {list && <><span>전체 {(props.all??list.total).toLocaleString()}건</span>
          <span>조회 {list.total.toLocaleString()}건</span>
          <Pager total={list.total} page={page} set={move} size={perPage}/></>}
        <DensityButton label/>
      </div>
    </div>
    {split && <><Divider set={resize}/><aside className="desk-inspect" aria-label={details}>
      <div className="desk-inspect-head"><h3>{details}</h3>
        <button type="button" className="icon" aria-label="상세 닫기" onClick={()=>setPanel(false)}><X size={16}/></button>
      </div>
      <div className="desk-inspect-body" key={selected.id}>{inspect(selected)}</div>
    </aside></>}
    {preview && <Modal title={details} close={()=>show(undefined)}>
      <div className="desk-inspect-body">{inspect(preview)}</div>
    </Modal>}
  </section>;
}
