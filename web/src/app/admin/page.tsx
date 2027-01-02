import { connection } from "next/server";
import { headers } from "next/headers";
import { OrganizationFinder } from "@/components/OrganizationFinder";
import { Console } from "@/components/Console";
import "./font.css";
import "../requests.css";
import "./applications.css";
import "../console.css";
import "./devices.css";
import "./management.css";
import "../desk.css";

export const metadata = {
  title: "MovePass · 관리자",
  robots: { index: false, follow: false },
};

export default async function Admin() {
  await connection();
  const domain=process.env.FP_TENANT_DOMAIN;
  const host=(await headers()).get("host")?.toLowerCase();
  if (domain && (!host || !host.endsWith("."+domain))) return <OrganizationFinder/>;
  return <Console tenant={!!domain} demo={process.env.FP_DEMO === "1"} />;
}
