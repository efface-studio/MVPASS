import Image from "next/image";
import { Settings } from "lucide-react";

export function TerminalBar({status="출석 대기"}: {status?:string}) {
  return <div className="mp-terminal-bar">
    <Image src="/mvpass.svg" width={120} height={20} alt="" unoptimized/>
    <span>{status}</span><Settings/>
  </div>;
}
