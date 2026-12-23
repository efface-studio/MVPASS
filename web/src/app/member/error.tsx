"use client";

import { useEffect, useRef } from "react";
import { CloudOff, RefreshCw } from "lucide-react";
import { Wordmark } from "@/components/Wordmark";
import styles from "./error.module.css";

export default function MemberError(){
  const page=useRef<HTMLElement>(null);
  useEffect(()=>{page.current?.focus();},[]);
  return <main className={styles.recovery} ref={page} tabIndex={-1} aria-labelledby="recovery-title">
    <Wordmark width={106} alt="MovePass" eager/>
    <section>
      <CloudOff aria-hidden size={44} strokeWidth={1.7}/>
      <h1 id="recovery-title">화면을 불러오지 못했어요</h1>
      <p>인터넷 연결을 확인하고 다시 불러와 주세요.</p>
      <p>신청서를 제출했다면 신청 내역을 먼저 확인해 주세요.</p>
      <button type="button" className="btn primary" onClick={()=>window.location.reload()}>
        <RefreshCw size={18} aria-hidden/>다시 불러오기
      </button>
    </section>
  </main>;
}
