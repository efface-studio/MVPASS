import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { languages, type Language } from "../lib/publicLocale";
import { Recovery } from "./Recovery";
import { notice, type Context } from "./messages";

const output = ".next/recovery";
const styles = "body{margin:0}" + readFileSync("src/recovery/screen.css", "utf8");
const icon = "data:image/svg+xml;base64," + readFileSync("src/app/icon.svg").toString("base64");
const logo = "data:image/svg+xml;base64," + readFileSync("public/mvpass.svg").toString("base64");
mkdirSync(output, { recursive: true });
// Create a public build artifact instead of inheriting the source checkout's
// file mode. The gateway serves it under a different unprivileged user.
writeFileSync(output + "/offline-init.js", readFileSync("public/offline-init.js"));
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

function documentHtml(code: number, lang: Language, context: Context, styles: string, script: string) {
  const body = renderToStaticMarkup(<Recovery code={code} lang={lang} context={context} logo={logo}/>);
  const { title } = notice(code, context, lang);
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><link rel="icon" type="image/svg+xml" href="${icon}"><title>${code} · ${title} | MVPASS</title><style>${styles}</style>${script}</head><body>${body}</body></html>`;
}

function write(name: string, code: number, lang: Language, context: Context = "page") {
  const visit = context === "tenant" ? '<script src="/_recovery/visit.js" defer></script>' : "";
  const script = '<script async src="/offline-init.js"></script>' + visit;
  writeFileSync(output + "/" + name + ".html", documentHtml(code, lang, context, inlineDigits(code), script));
}

const codes = [400,401,402,403,404,405,406,407,408,409,410,411,412,413,414,415,416,417,418,421,422,423,424,
  425,426,428,429,431,451,500,501,502,503,504,505,506,507,508,510,511,520,521,522,523,524,525,526,530];
const locales = Object.keys(languages) as Language[];
for (const lang of locales) {
  for (const code of codes) write(lang + "-" + code, code, lang);
}
write("tenant", 404, "ko", "tenant");
write("signIn", 400, "ko", "signIn");
write("member", 500, "ko", "member");

// Bundle the four translations with one copy of the 503 artwork. The browser
// installs this single script atomically, without caching any visited page.
const reconnect = readFileSync(".next/recovery-tools/recovery/reconnect.js", "utf8").replaceAll("\r\n", "\n");
const hash = createHash("sha256").update(reconnect).digest("base64");
const policy = "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; img-src data:; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; script-src 'sha256-" + hash + "'";
const offline = Object.fromEntries(locales.map(lang => [
  lang, documentHtml(503, lang, "offline", "/*OFFLINE_CSS*/", "<script>" + reconnect + "</script>"),
]));
const worker = readFileSync("src/recovery/offline-worker.js", "utf8");
writeFileSync(output + "/offline-worker.js",
  "self.offlineNotice = " + JSON.stringify({ pages: offline, styles: inlineDigits(503), policy }) + ";\n" + worker);
