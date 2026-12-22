import type { MetadataRoute } from "next";
import { publicPages } from "@/lib/publicSite";

export default function sitemap(): MetadataRoute.Sitemap {
  return Object.values(publicPages).map(({url}) => ({url}));
}
