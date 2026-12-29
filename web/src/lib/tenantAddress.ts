import { toUnicode } from "punycode/";
import { origin } from "./publicSite";

export const tenantDomain = new URL(origin).hostname;
const reserved = new Set(["admin","www","api","devices","mail"]);
const addressPattern = /^[a-z0-9가-힣](?:[a-z0-9가-힣-]{0,61}[a-z0-9가-힣])?$/;

// Display only the alphabet accepted by the tenant API. Preserve DNS labels
// for request routing and comparisons. Only the account prefix is localized.
export function tenantLabel(slug: string) {
  if (!slug.startsWith("xn--") || !addressPattern.test(slug)) return slug;
  try {
    const label = toUnicode(slug);
    if (addressPattern.test(label) && /[가-힣]/.test(label)
      && new URL("https://" + label + "." + tenantDomain).hostname === slug + "." + tenantDomain) {
      return label;
    }
  } catch {
    // Leave invalid or unsupported labels in ASCII.
  }
  return slug;
}

export function kioskLabel(login: string) {
  const dot = login.indexOf(".");
  if (dot <= 0 || login.lastIndexOf(".") !== dot) return login;
  return tenantLabel(login.slice(0, dot)) + login.slice(dot);
}

export function tenantLink(url: string) {
  // Only change the hostname of our own HTTPS links. Keep signed fragments intact.
  return url.replace(/^https:\/\/(xn--[a-z0-9-]+)\.([^/?#]+)(?=[/?#]|$)/,
    (host, slug: string, domain: string) => domain === tenantDomain
      ? "https://" + tenantLabel(slug) + "." + domain : host);
}

export function customerAddress(input: string) {
  const label = input.trim().normalize("NFC").toLowerCase();
  if (!addressPattern.test(label) || reserved.has(label)) return null;
  try {
    const address = new URL("https://" + label + "." + tenantDomain);
    const slug = address.hostname.split(".")[0];
    if (!slug || slug.length > 63 || address.hostname !== slug+"."+tenantDomain || reserved.has(slug)) return null;
    const display = tenantLabel(slug);
    if (display.startsWith("xn--")) return null;
    const root = "https://" + display + "." + tenantDomain;
    return { slug, root, admin:root+"/admin" };
  } catch {
    return null;
  }
}
