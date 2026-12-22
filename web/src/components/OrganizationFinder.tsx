"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import { OrganizationAddress } from "./OrganizationAddress";
import { customerAddress } from "@/lib/tenantAddress";
import { Brand } from "./Shared";

export function OrganizationFinder() {
  const [code, setCode] = useState("");
  const [error, fail] = useState("");
  function visit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const address = customerAddress(code);
    if (!address) { fail("기관 코드를 확인해 주세요. 한글, 영문, 숫자, 하이픈을 사용할 수 있습니다."); return; }
    window.location.assign(address.admin);
  }
  return <main className="signin">
    <section className="sign-panel">
      <form onSubmit={visit}>
        <Link href="/" className="sign-brand" aria-label="MVPASS 홈" prefetch={false}><Brand/></Link>
        <h1>기관 관리자 로그인</h1>
        <p className="muted">기관 코드만 입력하면 해당 기관의 관리자 로그인 화면으로 이동합니다.</p>
        <OrganizationAddress label="기관 주소" value={code} invalid={!!error}
          onChange={value=>{setCode(value);fail("");}}/>
        {error && <p className="notice error" role="alert">{error}</p>}
        <button type="submit" className="btn primary">관리자 페이지로 이동<ArrowRight aria-hidden/></button>
      </form>
    </section>
  </main>;
}
