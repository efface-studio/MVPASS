import { textField } from "./api";

export const roles = ["adult", "youth", "leader"] as const;
export type Role = typeof roles[number];
export const roleLabel = { adult:"일반", youth:"청소년", leader:"인솔자" };
export const roleOptions = roles.map(value => ({ value, label:roleLabel[value] }));
export const attributes = ["name", "phone", "band"] as const;
export type Attribute = typeof attributes[number];
export const fieldLabel = { name:"이름", phone:"연락처", band:"연령대" };
export const bands = {
  under7:"7세 미만", "7-12":"7~12세", "13-15":"13~15세", "16-18":"16~18세", "19-24":"19~24세", "25+":"25세 이상"
};
export type Band = keyof typeof bands;
export const modes = { simple:"간편 입력", members:"전원 회원 확인", mixed:"회원·비회원 혼합" };
export type Mode = keyof typeof modes;
export interface RosterPolicy extends Record<Role,Attribute[]> {
  mode:Mode;
  maximum:number;
  youth_per_leader:number;
  member_leaders:boolean;
  count_quota:boolean;
  block_overlap:boolean;
  allow_updates:boolean;
  change_notice:number;
}

export interface Companion {
  role:Role;
  member:boolean;
  name?:string;
  phone?:string;
  band?:Band;
}

export function defaults(mode:Mode):RosterPolicy {
  return {mode,maximum:100,adult:["name"],youth:["band"],leader:["name","phone"],
    youth_per_leader:0,member_leaders:false,count_quota:false,block_overlap:true,allow_updates:false,change_notice:0};
}

export function memberRequired(options:RosterPolicy,role:Role) {
  return options.mode==="members" || role==="leader" && options.member_leaders;
}

export function roleOf(value:string) {
  const role=roles.find(v=>v===value);
  if(!role)throw Error("동반자 역할을 선택해 주세요.");
  return role;
}

export function readRoster(data:FormData,quantity:number) {
  if(!data.has("with_party") || quantity===1)return undefined;
  if(!Number.isSafeInteger(quantity)||quantity<2||quantity>101)throw Error("이용 인원을 확인해 주세요.");
  const entries=Array.from({length:quantity-1},(_,i)=>{
    const get=(key:string)=>textField(data,"guest_"+i+"_"+key);
    const role=roleOf(get("role"));
    const code=get("code").replace(/[- ]/g,"");
    if(data.has("guest_"+i+"_code")){
      if(!/^\d{12}$/.test(code))throw Error("동반자 "+(i+1)+"의 참여 번호 12자리를 입력해 주세요.");
      return {role,code};
    }
    const fields:Partial<Record<Attribute,string>>={};
    for(const key of attributes){
      if(!data.has("guest_"+i+"_"+key))continue;
      const answer=get(key);
      if(!answer)throw Error("동반자 "+(i+1)+"의 "+fieldLabel[key]+" 항목을 확인해 주세요.");
      fields[key]=key==="phone"?answer.replace(/[- ]/g,""):answer;
    }
    return {role,...fields};
  });
  if(!data.has("party_confirmed"))throw Error("동반자의 정보 제공 허락을 확인해 주세요.");
  return {entries,confirmed:true};
}
