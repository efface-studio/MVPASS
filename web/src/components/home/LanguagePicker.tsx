"use client";

import { ChevronDown, Globe } from "lucide-react";
import { languages, isLanguage, prefix, words, type Language } from "@/lib/publicLocale";

export function LanguagePicker({ lang }: { lang: Language }) {
  function change(value: string) {
    if (!isLanguage(value) || lang === value) return;
    const { pathname, search, hash } = location;
    const path = pathname.slice(prefix(lang).length);
    const target = prefix(value) + (path === "/" || path === "/home" ? "" : path);
    location.assign((target || "/") + search + hash);
  }
  return <label className="mp-language">
    <Globe size={17} aria-hidden/>
    <select aria-label={words(lang)("언어 변경", "Change language", "切换语言", "言語を変更")}
      value={lang} onChange={event => change(event.target.value)}>
      {Object.entries(languages).map(([code, name]) =>
        <option key={code} value={code} lang={code}>{name}</option>)}
    </select>
    <ChevronDown size={15} aria-hidden/>
  </label>;
}
