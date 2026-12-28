import { applicationKinds, type Receipt } from "./applications";

// Plain text only. Fold at a Unicode boundary (RFC 5545, 75 octets including the continued space).
function line(value:string) {
  const encoder=new TextEncoder();
  let length=0,output="";
  for(const character of value){
    const size=encoder.encode(character).length;
    if(length+size>75){output+="\r\n ";length=1;}
    length+=size;
    output+=character;
  }
  return output;
}

function escapeText(value:string){
  return value.replace(/[\u0000-\u001f\u007f]/g," ").replace(/[\\;,]/g,"\\$&");
}

const utc=(seconds:number)=>new Date(seconds*1000).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");

export function calendarFile(entry:Receipt,site:string){
  // Use UTC and a stable, non-sensitive event ID. Never export names of applicants, QR or access tokens.
  const title=entry.resource_name||entry.event_name||applicationKinds[entry.kind].title;
  return [
    "BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//MovePass//Member schedule//KO","CALSCALE:GREGORIAN",
    "BEGIN:VEVENT","UID:"+escapeText(entry.id)+"@mvpass.kr","DTSTAMP:"+utc(entry.updated_at),
    "SEQUENCE:"+String(entry.calendar_revision??0),"LAST-MODIFIED:"+utc(entry.updated_at),
    "DTSTART:"+utc(entry.starts),"DTEND:"+utc(entry.ends),"SUMMARY:"+escapeText(title),
    "LOCATION:"+escapeText([site,entry.event_location].filter(Boolean).join(" · ")),
    "END:VEVENT","END:VCALENDAR","",
  ].map(line).join("\r\n");
}

export function saveSchedule(entry:Receipt,site:string){
  const file=new Blob([calendarFile(entry,site)],{type:"text/calendar;charset=utf-8"});
  const url=URL.createObjectURL(file);
  const link=document.createElement("a");
  link.href=url;
  link.download="MovePass.ics";
  link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),60000);
}
