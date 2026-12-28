import type { Context } from "@/lib/types";

export type Club = {
  id:string; name:string; field:string; summary:string; description:string; meeting_info:string;
  target:string; active:boolean; recruiting:boolean; sort_order:number; revision:number;
};
export type Role="member"|"leader";
export type Listing=Omit<Club,"description"> & {member_count:number;pending:number;role:Role|null;manages:boolean};
export const decisions={pending:"심사 중",approved:"승인",rejected:"반려",cancelled:"신청 취소"};
export const categories={notice:"공지",schedule:"일정",activity:"활동"};
export const attendance={present:"출석",late:"지각",absent:"결석",excused:"인정 결석"};
export type Result=keyof typeof attendance;
export type Notice={id:string;kind:keyof typeof categories;title:string;body:string;published_at:number;revision:number};
export type Review={id:string;state:keyof typeof decisions;reason:string;submitted_at:number;decided_at:number|null};
type MemberInfo={name:string;role:Role};
type SessionInfo={id:string;day:string;title:string;closes_at:number|null};
type Mark={status:Result|null;method:"self"|"manager"|null;checked_at:number|null};
export type MyClub={
  club:Club;role:Role|null;manages:boolean;applications:Review[];posts?:Notice[];members?:MemberInfo[];
  attendance?:(SessionInfo&Mark)[];
};
export type Totals=Record<Result,number>&{total:number};
export type ClubManagement={
  club:Club;members:(MemberInfo&{user_id:string;joined_at:number})[];
  managers?:{user_id:string;name:string;assigned_at:number}[];
  applications:(Review&{name:string;motivation:string})[];posts:Notice[];
  sessions:(SessionInfo&Totals&{revision:number})[];
  stats:(Totals&{user_id:string;name:string})[];
};
export type Roll=SessionInfo&{revision:number;records:(Mark&{user_id:string;name:string;note:string})[]};
export interface Access {ctx?:Context;path:string;csrf:string;area:"admin"|"member"}
export interface Panel extends Access {data:ClubManagement;refresh:()=>void}
