"use client";

import Image from "next/image";

export function StatusBar() {
  return <div className="mp-phone-status" aria-hidden="true">
    <span>1:10</span>
    <span className="mp-island" />
    <svg viewBox="0 0 76 14" fill="currentColor">
      <rect x="1" y="8" width="3.8" height="5" rx="1"/>
      <rect x="6" y="6" width="3.8" height="7" rx="1"/>
      <rect x="11" y="3" width="3.8" height="10" rx="1"/>
      <rect x="16" y="1" width="3.8" height="12" rx="1"/>
      <path d="M25 4.6a13 13 0 0 1 18 0l-2 2a10 10 0 0 0-14 0zm3.4 3.2a8 8 0 0 1 11.2 0l-2 2a5 5 0 0 0-7.2 0zm3.3 3.1a3.4 3.4 0 0 1 4.6 0L34 13.3z"/>
      <rect x="48" y="1" width="24" height="12" rx="3.8" fill="none" stroke="currentColor" opacity=".46"/>
      <path d="M73.8 5a2.2 2.2 0 0 1 0 4z" opacity=".5"/>
      <rect x="49.6" y="2.6" width="20.8" height="8.8" rx="2.4"/>
    </svg>
  </div>;
}

export function IPhoneScreen() {
  return <div className="mp-phone-glass">
    <StatusBar/>
    <div className="mp-ios">
      <Image src="/product/ios-checked.webp?v=52v" alt="" width={1206} height={2334} sizes="(max-width: 1100px) 16vw, 172px" />
    </div>
  </div>;
}
