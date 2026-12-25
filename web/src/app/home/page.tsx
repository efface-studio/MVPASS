import { Landing } from "@/components/home/Landing";
import { publicMetadata } from "@/lib/publicSite";
import "../home.css";
import "../reception.css";

export const metadata = publicMetadata("home");
export default function Home() {
  return <Landing lang="ko"/>;
}
