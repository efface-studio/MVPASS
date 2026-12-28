import { useId, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Layer } from "./Picker";

type PopProps = {
  label: string;
  icon: ReactNode;
  className?: string;
  children: ReactNode;
};

export function ToolPopup({ label, icon, className = "", children }: PopProps) {
  const id = useId();
  const [anchor, show] = useState<HTMLButtonElement | null>(null);
  return <>
    <button type="button" className={"tool-button " + className} aria-label={label} data-tip={label}
      aria-haspopup="dialog" aria-controls={anchor ? id : undefined} aria-expanded={!!anchor}
      onClick={event => show(anchor ? null : event.currentTarget)}>{icon}</button>
    {anchor && <Layer trigger={anchor} id={id} label={label} role="dialog" close={() => show(null)}>
      <div className="tool-pop" onClick={event => {
        if (event.target instanceof Element && event.target.closest("button,a")) {
          if (event.currentTarget.contains(document.activeElement)) anchor.focus({preventScroll:true});
          show(null);
        }
      }}>
        <div className="pop-title"><b>{label}</b>
          <button type="button" className="icon" aria-label="닫기"><X size={16}/></button>
        </div>
        {children}
      </div>
    </Layer>}
  </>;
}
