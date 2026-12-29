import { CalendarDays } from "lucide-react";
import type { ReactNode } from "react";

const day = new Intl.DateTimeFormat("ko-KR",{
  timeZone:"Asia/Seoul",year:"numeric",month:"long",day:"numeric",
});

const weekday = new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul", weekday:"short"});

export function DeskHeading({title,children}:{title:string;children?:ReactNode}) {
  const today = new Date();
  return <div className="desk-heading">
    <div><h1>{title}</h1><span className="desk-date"><CalendarDays aria-hidden size={15}/>{day.format(today)} ({weekday.format(today)})</span></div>
    {children && <div className="desk-heading-actions">{children}</div>}
  </div>;
}
