export interface Hours { start:number; end:number }
export interface Block extends Hours { day:string; reason:string }
export interface Booking {
  roster?:import("./roomParty").RosterPolicy|null;
  interval:number;
  start_interval?:number|null;
  minimum?:number;
  release_at?:number;
  first_day?:string|null;
  last_day?:string|null;
  maximum:number;
  advance_days:number;
  same_day:boolean;
  cutoff:number;
  notice:number;
  cancel_notice:number;
  automatic:boolean;
}
export interface WeeklyBreak extends Hours {
  weekday:number;
  first?:string|null;
  last?:string|null;
  exceptions?:string[];
}
export interface Calendar extends Booking {
  breaks?:WeeklyBreak[];
  special?:{day:string;hours:Hours|null;skip_breaks?:boolean}[];
  closures?:{first:string;last:string;reason?:string}[];
  weekly:(Hours|null)[];
  blocks:Block[];
}
export interface Rules extends Calendar {
  walk_in?:boolean;
  walk_end?:"duration"|"boundary"|"choice";
  walk_minimum?:number;
  conditions?:import("./conditions").Conditions;
}
export interface RuleResult { settings:Rules|null; inherited:Rules|null; revision:number; limit:number }
export interface Slots {
  day:string;
  slots:[number,number][];
  reason:string;
  interval?:number;
  minimum?:number;
}
export interface SlotQuery {
  resource_id:string;day?:string;from_day?:string;minutes?:number;kind?:"room"|"item";quantity?:number;linked_id?:string|null;
}
export type LoadSlots = (data:SlotQuery,signal:AbortSignal)=>Promise<Slots>;

export function clock(minutes:number) {
  return [Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,"0")).join(":");
}

// Fixed KST calendar bounds only. Hours, closures and inventory come from /slots.
export function bookingDateAvailable(day:string,now:string,policy?:Booking) {
  const today=now.slice(0,10);
  if(day<today)return false;
  if(!policy)return true;
  if((policy.first_day && day<policy.first_day)||(policy.last_day && day>policy.last_day))return false;
  const days=(Date.parse(day)-Date.parse(today))/86400000;
  const minute=Number(now.slice(11,13))*60+Number(now.slice(14,16));
  if(days>policy.advance_days || (days===policy.advance_days && minute<(policy.release_at??0)))return false;
  return days>0 || (policy.same_day && minute<policy.cutoff);
}

export function exampleRules(limit:number,interval=60):Rules {
  return {
    weekly:Array.from({length:7},(_,i)=>i===6?null:{start:540,end:i===5?1080:1260}),
    blocks:[],interval,maximum:180,advance_days:Math.min(30,limit),
    same_day:true,cutoff:1440,notice:0,cancel_notice:0,automatic:false,
  };
}
