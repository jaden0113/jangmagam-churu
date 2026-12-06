import type { MetadataRoute } from "next";
import { listBriefs } from "@/lib/briefs";
import { siteUrl } from "@/lib/paths";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteUrl();
  const briefs = await listBriefs();
  return [
    { url: origin, lastModified: new Date(), changeFrequency: "daily", priority: 0.8 },
    { url: `${origin}/archive`, changeFrequency: "daily", priority: 0.6 },
    ...briefs.map((brief) => ({
      url: `${origin}/brief/${brief.date}`,
      lastModified: brief.data.generatedAt,
      changeFrequency: "weekly" as const,
      priority: 0.9,
    })),
  ];
}
