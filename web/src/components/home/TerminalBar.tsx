import { Wordmark } from "../Wordmark";
import { Settings } from "lucide-react";

export function TerminalBar() {
  return <div className="mp-terminal-bar">
    <Wordmark width={120} alt=""/>
    <span>온라인</span><Settings/>
  </div>;
}
