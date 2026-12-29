import { useState, type ReactNode } from "react";
import { Search, RotateCcw } from "lucide-react";
import { Picker } from "../Picker";

export const blanks = {q:"",role:"",status:"",connected:"",site_id:"",review:""};
type Filters = typeof blanks;
type FilterProps = {
  label: string;
  roles: Record<string,string>;
  statuses: Record<string,string>;
  value: Filters;
  onChange: (filters: Filters) => void;
  children?: ReactNode;
};

function choices(labels:Record<string,string>) {
  return Object.entries(labels).map(([value,label]) => ({value,label}));
}

export default function AccountFilters({label, roles, statuses, value, onChange, children}:FilterProps) {
  const [draft, setDraft] = useState(value.q);
  return <div className="op-account-filters">
    <form role="search" aria-label={label+" 조건"} onSubmit={event=>{
      event.preventDefault();
      onChange({...value,q:draft.trim()});
    }}>
      <label className="search">
        <Search aria-hidden size={16}/>
        <input type="search" aria-label={label} placeholder={label} maxLength={64}
          autoComplete="off" value={draft} onChange={event=>setDraft(event.target.value)}/>
      </label>
      <button className="btn" type="submit">검색</button>
    </form>
    <div role="group" aria-label="계정 필터">
      {children}
      <Picker label="권한" value={value.role} onChange={role=>onChange({...value,role})}
        options={[{value:"",label:"모든 권한"},...choices(roles)]}/>
      <Picker label="계정 상태" value={value.status} onChange={status=>onChange({...value,status})}
        options={[{value:"",label:"모든 상태"},...choices(statuses)]}/>
      <Picker label="접속 상태" value={value.connected} onChange={connected=>onChange({...value,connected})}
        options={[{value:"",label:"접속 전체"},{value:"true",label:"접속 중"},{value:"false",label:"미접속"}]}/>
      {(draft || Object.values(value).some(Boolean)) && <button className="link op-clear-filters"
        type="button" onClick={()=>{setDraft("");onChange(blanks);}}><RotateCcw size={14} aria-hidden/>초기화</button>}
    </div>
  </div>;
}
