"use client";

import { Globe } from "lucide-react";
import { languages, isLanguage, prefix, words, type Language } from "@/lib/publicLocale";
import { Picker } from "../Picker";
import { useInteractive } from "./useInteractive";

const options = Object.entries(languages).map(([value, label]) => ({ value, label, lang: value }));

export function LanguagePicker({ lang }: { lang: Language }) {
  const interactive = useInteractive();
  function change(value: string) {
    if (!isLanguage(value) || lang === value) return;
    const { pathname, search, hash } = location;
    const path = pathname.slice(prefix(lang).length);
    const target = prefix(value) + (path === "/" || path === "/home" ? "" : path);
    location.assign((target || "/") + search + hash);
  }
  return <Picker
    className="mp-language"
    disabled={!interactive}
    label={words(lang)("언어 변경", "Change language", "切换语言", "言語を変更")}
    prefix={<Globe size={17} aria-hidden/>}
    options={options}
    value={lang}
    onChange={change}
  />;
}
