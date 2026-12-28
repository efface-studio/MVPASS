import { prefix, type Language } from "@/lib/publicLocale";

export const planCodes = ["basic", "standard", "institution"] as const;
export const topics = [
  "attendance",
  "face",
  "events",
  "rooms",
  "rentals",
  "booking",
  "sites",
  "visits",
  "waitlist",
  "reports",
  "clubs",
  "custom",
  "website",
  "consultation",
] as const;
export type Topic = (typeof topics)[number];
export type InquirySelection = {
  plan?: (typeof planCodes)[number];
  months?: 12 | 36;
  interests?: Topic[];
};

// Only product options go in the link. Contact details never belong in a URL.
export function contactLink(lang: Language, selection: InquirySelection = {}) {
  const q = new URLSearchParams();
  if (selection.plan) q.set("plan", selection.plan);
  if (selection.months) q.set("months", String(selection.months));
  selection.interests?.forEach((item) => q.append("topic", item));
  return prefix(lang) + "/contact" + (q.size ? "?" + q : "");
}

export function selectedOptions(query: string): InquirySelection {
  const q = new URLSearchParams(query);
  return {
    plan: planCodes.find((value) => value === q.get("plan")),
    months: ([12, 36] as const).find((value) => String(value) === q.get("months")),
    interests: topics.filter((item) => q.getAll("topic").includes(item)),
  };
}
