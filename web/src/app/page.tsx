import { connection } from "next/server";
import { Console } from "@/components/Console";

export default async function Home() {
  await connection();
  return <Console demo={process.env.FP_DEMO === "1"} />;
}
