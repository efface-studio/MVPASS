import { Wordmark } from "../Wordmark";
import { Settings } from "lucide-react";

export function TerminalBar({status="출석 대기"}: {status?:string}) {
  return <div className="mp-terminal-bar">
    <Wordmark width={120} alt=""/>
    <span>{status}</span><Settings/>
  </div>;
}
