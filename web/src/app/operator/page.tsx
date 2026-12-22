import { connection } from "next/server";
import { Platform } from "@/components/operator/Platform";
import "../admin/font.css";
import "./branding.css";
import "./operator.css";

export const metadata = {
  title:"MVPASS · 서비스 운영자",
  robots:{index:false,follow:false,nocache:true},
};

export default async function OperatorPage(){
  await connection();
  return <Platform/>;
}
