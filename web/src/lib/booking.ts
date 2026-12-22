export interface Hours { start:number; end:number }
export interface Block extends Hours { day:string; reason:string }
export interface Booking {
  interval:number;
  maximum:number;
  advance_days:number;
  same_day:boolean;
  cutoff:number;
  notice:number;
  cancel_notice:number;
  automatic:boolean;
}
export interface Rules extends Booking {
  weekly:(Hours|null)[];
  blocks:Block[];
}
export interface RuleResult { settings:Rules|null; inherited:Rules|null; revision:number; limit:number }
export interface Slots {
  day:string;
  slots:[number,number][];
  reason:string;
  interval?:number;
}
export type LoadSlots = (data:{resource_id:string;day?:string},signal:AbortSignal)=>Promise<Slots>;

export function clock(minutes:number) {
  return [Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,"0")).join(":");
}

export function exampleRules(limit:number):Rules {
  return {
    weekly:Array.from({length:7},(_,i)=>i===6?null:{start:540,end:i===5?1080:1260}),
    blocks:[],interval:60,maximum:180,advance_days:Math.min(30,limit),
    same_day:true,cutoff:1440,notice:0,cancel_notice:0,automatic:false,
  };
}
