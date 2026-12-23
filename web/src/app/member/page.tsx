import { connection } from "next/server";
import { MemberHome } from "@/components/member/MemberHome";
import "../admin/font.css";
import "../requests.css";
import "../apply/apply.css";
import "./member.css";
import "../../components/center/center.css";
import "./portal.css";

export const metadata = {
  title:"MVPASS · 기관 홈",
  robots:{index:false,follow:false,nocache:true},
};

export default async function MemberPage(){
  await connection();
  return <MemberHome/>;
}
