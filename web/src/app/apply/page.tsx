import { connection } from "next/server";
import { PublicApplication } from "@/components/PublicApplication";
import "../admin/font.css";
import "../../components/center/center.css";
import "../requests.css";
import "./apply.css";
import "../member/portal.css";

export const metadata = {
  title: "MovePass · 이용 신청",
  description: "방문할 사업장의 장소 대관, 행사 참가, 물품 대여를 신청하고 처리 상태를 확인하세요.",
  robots: {index:false, follow:false},
};

export default async function Apply() {
  await connection();
  return <PublicApplication/>;
}
