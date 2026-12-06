import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BriefView } from "@/components/brief-view";
import { listBriefs, newerBriefDates, readBrief } from "@/lib/briefs";
import { isDate, siteUrl } from "@/lib/paths";

export const dynamic = "force-dynamic";

import { ogTitle } from "@/lib/seo";

type Props = { params: Promise<{ date: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { date } = await params;
  const brief = isDate(date) ? await readBrief(date) : null;
  if (!brief) return { title: "없는 브리프" };
  const canonical = `/brief/${brief.date}`;
  return {
    title: brief.title,
    description: brief.data.excerpt,
    alternates: { canonical },
    openGraph: {
      title: ogTitle(brief.title),
      siteName: "장마감 츄르",
      locale: "ko_KR",
      description: brief.data.excerpt,
      type: "article",
      url: canonical,
      publishedTime: `${brief.date}T16:30:00+09:00`,
      images: [{ url: `/media/${brief.date}/04_daily_table.png`, alt: "한눈에 보는 마감 성적" }],
    },
    twitter: {
      card: "summary_large_image",
      title: ogTitle(brief.title),
      description: brief.data.excerpt,
      images: [`/media/${brief.date}/04_daily_table.png`],
    },
  };
}

export default async function BriefPage({ params }: Props) {
  const { date } = await params;
  if (!isDate(date)) notFound();
  const [brief, all] = await Promise.all([readBrief(date), listBriefs()]);
  if (!brief) notFound();
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: brief.title,
    datePublished: `${brief.date}T16:30:00+09:00`,
    dateModified: brief.meta.updatedAt || brief.data.generatedAt,
    inLanguage: "ko",
    author: { "@type": "Person", name: "Jaden" },
    description: brief.data.excerpt,
    mainEntityOfPage: `${siteUrl()}/brief/${brief.date}`,
    image: [`${siteUrl()}/media/${brief.date}/04_daily_table.png`],
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <BriefView brief={brief} newerDates={newerBriefDates(brief.date, all)} />
    </>
  );
}
