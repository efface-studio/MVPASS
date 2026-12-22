import type { Entitlements, Feature, Plan } from "@/lib/features";

export interface Option {
  key: Feature;
  name: string;
  group: string;
  minimum: Plan;
  requires: Feature[];
  any_of: Feature[];
}
export interface Operator {
  login: string;
  csrf: string;
  plans: Record<Plan,string>;
  options: Option[];
}
export interface Customer extends Entitlements {
  id: string;
  name: string;
  slug: string;
  enabled: boolean;
  updated_at: string;
  created_at: string;
}
export interface Details {
  organization: Customer;
  history: {
    login: string;
    action: "created" | "paused" | "resumed" | "updated";
    snapshot: Entitlements & { name:string; enabled:boolean };
    created_at: string;
  }[];
}

export const tiers: Plan[] = ["basic","standard","institution"];
export const rankAllows = (plan:Plan,option:Option) => tiers.indexOf(plan)>=tiers.indexOf(option.minimum);

export function extras(options:Option[],plan:Plan,keys:Feature[]) {
  return options.filter(o=>keys.includes(o.key)&&!rankAllows(plan,o)).map(o=>o.key);
}

export function preset(options:Option[], plan:Plan) {
  return options.filter(option=>rankAllows(plan,option)).map(o=>o.key);
}

export function toggleOption(options:Option[], selected:Feature[], option:Option) {
  const next=new Set(selected);
  if (next.has(option.key)) {
    next.delete(option.key);
    // A prerequisite can itself be removed when its own prerequisite is cleared.
    let size;
    do {
      size=next.size;
      for (const o of options) {
        if (o.requires.some(key=>!next.has(key)) || (o.any_of.length && !o.any_of.some(key=>next.has(key)))) next.delete(o.key);
      }
    } while (next.size!==size);
  } else {
    const add=(o:Option)=>{
      if(next.has(o.key)) return;
      next.add(o.key);
      for (const required of o.requires) {
        const match=options.find(other=>other.key===required);
        if(match) add(match);
      }
    };
    add(option);
  }
  return options.filter(o=>next.has(o.key)).map(o=>o.key);
}

export function labels(options:Option[], keys:Feature[]) {
  return options.filter(o=>keys.includes(o.key)).map(o=>o.name).join(", ");
}

export function updated(date:string) {
  return new Intl.DateTimeFormat("ko-KR", {dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Seoul"}).format(new Date(date));
}
