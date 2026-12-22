"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import { customerAddress, tenantDomain } from "@/lib/tenantAddress";
import { Brand } from "./Shared";

export function OrganizationFinder() {
  const [code, setCode] = useState("");
  const [error, fail] = useState("");
  function visit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const label = code.trim().toLowerCase().replace(/^https:\/\//,"").replace(/\/(?:admin\/?)?$/,"");
    const address = customerAddress(label.endsWith("."+tenantDomain) ? label.slice(0,-tenantDomain.length-1) : label);
    if (!address) { fail("기관 주소를 확인하세요. 예시 주소는 youth.mvpass.kr입니다."); return; }
    window.location.assign(address.admin);
  }
  return <main className="signin">
    <section className="sign-panel">
      <form onSubmit={visit}>
        <Link href="/" className="sign-brand" aria-label="MVPASS 홈" prefetch={false}><Brand/></Link>
        <h1>기관 관리자 로그인</h1>
        <p className="muted">기관 주소를 입력하면 해당 기관의 관리자 로그인 화면으로 이동합니다.</p>
        <label>기관 주소 또는 조직 코드
          <input value={code} required onChange={e=>{setCode(e.target.value);fail("");}} autoCapitalize="none" autoComplete="organization"
            spellCheck={false} placeholder="youth.mvpass.kr" maxLength={120}/>
        </label>
        {error && <p className="notice error" role="alert">{error}</p>}
        <button type="submit" className="btn primary">관리자 페이지로 이동<ArrowRight aria-hidden/></button>
      </form>
    </section>
  </main>;
}
