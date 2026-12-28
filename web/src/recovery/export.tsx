import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { languages, type Language } from "../lib/publicLocale";
import { Recovery } from "./Recovery";
import { notice, type Context } from "./messages";

const output = ".next/recovery";
const styles = "body{margin:0}" + readFileSync("src/recovery/screen.css", "utf8");
const logo = "data:image/svg+xml;base64," + readFileSync("public/mvpass.svg").toString("base64");
mkdirSync(output, { recursive: true });
copyFileSync(".next/recovery-tools/recovery/visit.js", output + "/visit.js");

// An application outage must not trigger a second request for the illustration.
// Keep just the unique digits used by this page, once even for 404 or 500.
function inlineDigits(code: number) {
  return styles.replace(/url\("\.\/digits\/(\d)\.webp"\)/g, (_, digit: string) => {
    if (!String(code).includes(digit)) return "none";
    const image = readFileSync("src/recovery/digits/" + digit + ".webp");
    return 'url("data:image/webp;base64,' + image.toString("base64") + '")';
  });
}

function write(name: string, code: number, lang: Language, context: Context = "page") {
  const body = renderToStaticMarkup(<Recovery code={code} lang={lang} context={context} logo={logo}/>);
  const { title } = notice(code, context, lang);
  const script = context === "tenant" ? '<script src="/_recovery/visit.js" defer></script>' : "";
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${code} · ${title} | MVPASS</title><style>${inlineDigits(code)}</style>${script}</head><body>${body}</body></html>`;
  writeFileSync(output + "/" + name + ".html", html);
}

const codes = [400,401,402,403,404,405,406,407,408,409,410,411,412,413,414,415,416,417,418,421,422,423,424,
  425,426,428,429,431,451,500,501,502,503,504,505,506,507,508,510,511,520,521,522,523,524,525,526,530];
for (const lang of Object.keys(languages) as Language[]) {
  for (const code of codes) write(lang + "-" + code, code, lang);
}
write("tenant", 404, "ko", "tenant");
write("signIn", 400, "ko", "signIn");
write("member", 500, "ko", "member");
