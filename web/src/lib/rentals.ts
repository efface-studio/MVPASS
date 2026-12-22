export interface RentalRules {
  max_quantity:number;
  duration_minutes:number;
  pickup_minutes:number;
  pickup:string;
  return_place:string;
  members_only:boolean;
  self_service:boolean;
  linked_ids:string[];
}
export interface RentalOffer extends RentalRules {
  revision:number;
  available:number;
}
export interface Loan extends Pick<RentalRules,"duration_minutes"|"pickup_minutes"|"pickup"|"return_place"|"self_service"> {
  linked_name:string|null;
}
export interface Policy { settings:RentalRules|null;revision:number }
