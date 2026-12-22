import { origin } from "./publicSite";

export const tenantDomain = new URL(origin).hostname;
const reserved = new Set(["admin","www","api","devices","mail"]);
const addressPattern = /^[a-z0-9가-힣](?:[a-z0-9가-힣-]{0,61}[a-z0-9가-힣])?$/;

export function customerAddress(input: string) {
  const label = input.trim().toLowerCase();
  if (!addressPattern.test(label) || reserved.has(label)) return null;
  try {
    const address = new URL("https://" + label + "." + tenantDomain);
    const slug = address.hostname.split(".")[0];
    if (!slug || slug.length > 63 || address.hostname !== slug+"."+tenantDomain || reserved.has(slug)) return null;
    return { slug, root:address.origin, admin:address.origin+"/admin" };
  } catch {
    return null;
  }
}
