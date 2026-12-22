import type { Calendar } from "./booking";
import type { Conditions } from "./conditions";

export interface RentalRules {
  max_quantity:number;
  duration_minutes:number;
  pickup_minutes:number;
  pickup:string;
  return_place:string;
  members_only:boolean;
  self_service:boolean;
  linked_ids:string[];
  mode?:"instant"|"scheduled";
  review?:boolean;
  link_required?:boolean;
  link_per_unit?:boolean;
  return_in_hours?:boolean;
  calendar?:Calendar|null;
  conditions?:Conditions;
}
export interface RentalOffer extends Omit<RentalRules,"calendar"|"conditions"> {
  revision:number;
  available:number;
  automatic:boolean;
  reason:string;
}
export interface Loan extends Pick<RentalRules,"duration_minutes"|"pickup_minutes"|"pickup"|"return_place"|"self_service"|"mode"> {
  linked_name:string|null;
  linked_count?:number;
}
export interface Policy { settings:RentalRules|null;inherited:RentalRules|null;limit:number;revision:number }
export const defaultLoan:RentalRules={max_quantity:1,duration_minutes:60,pickup_minutes:10,pickup:"",
  return_place:"",members_only:false,self_service:false,linked_ids:[],mode:"instant"};
