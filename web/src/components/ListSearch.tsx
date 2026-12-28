import { useRef } from "react";
import { Search, X } from "lucide-react";

interface Props {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}

// For lists already loaded in the browser. Enter must not submit a parent edit form.
export function ListSearch({label, placeholder, value, onChange}: Props) {
  const ref = useRef<HTMLInputElement>(null);
  return <div className="search list-search">
    <Search size={16} aria-hidden/>
    <input ref={ref} type="search" value={value} placeholder={placeholder} aria-label={label} maxLength={100}
      onChange={e => onChange(e.target.value)}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") e.preventDefault();
        if (e.key === "Escape" && value) { e.preventDefault(); onChange(""); }
      }}/>
    {value && <button className="clear-search" type="button" aria-label="검색어 지우기"
      onClick={() => { onChange(""); ref.current?.focus(); }}><X size={15} aria-hidden/></button>}
  </div>;
}
