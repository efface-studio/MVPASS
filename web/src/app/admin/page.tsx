import { connection } from "next/server";
import { Console } from "@/components/Console";
import "./font.css";
import "../requests.css";
import "./applications.css";

export const metadata = {
  title: "MovePass · 관리자",
  robots: { index: false, follow: false },
};

export default async function Admin() {
  await connection();
  return <Console demo={process.env.FP_DEMO === "1"} />;
}
