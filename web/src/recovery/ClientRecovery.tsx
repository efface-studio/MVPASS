"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { isLanguage } from "../lib/publicLocale";
import { Recovery } from "./Recovery";
import "./screen.css";

export function ClientRecovery({ member = false }: { member?: boolean }) {
  const prefix = usePathname()?.split("/")[1] ?? "";
  const lang = isLanguage(prefix) ? prefix : "ko";
  useEffect(() => {
    document.querySelector<HTMLElement>(".mp-recovery main")?.focus();
  }, []);
  return <Recovery code={500} context={member ? "member" : "page"} lang={lang} onRetry={() => window.location.reload()}/>;
}
