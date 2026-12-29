import { connection } from "next/server";
import { Platform } from "@/components/operator/Platform";
import "../admin/font.css";
import "./branding.css";
import "./operator.css";
import "./updates.css";
import "./inquiries.css";
import "./approvals.css";
import "../console.css";
import "./workspace.css";
import "./account.css";
import "./users.css";
import "../desk.css";

export const metadata = {
  title:"MVPASS · 서비스 운영자",
  icons:{
    icon:[
      {url:"/favicon.ico?brand=iris&v=b30bebc8c4",type:"image/x-icon",sizes:"16x16 32x32 48x48"},
      {url:"/icon.svg?brand=iris&v=b30bebc8c4",type:"image/svg+xml",sizes:"any"},
    ],
    apple:{url:"/apple-icon.png?brand=iris&v=b30bebc8c4",sizes:"180x180",type:"image/png"},
  },
  robots:{index:false,follow:false,nocache:true},
};

export default async function OperatorPage(){
  await connection();
  return <Platform/>;
}
