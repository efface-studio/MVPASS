import { connection } from "next/server";
import { Install } from "./Install";
import "../admin/font.css";
import "./install.css";

export const metadata = {
  title: "MVPASS · 키오스크 앱 설치",
  robots: { index:false, follow:false },
};

export default async function InstallerPage() {
  await connection();
  return <Install/>;
}
