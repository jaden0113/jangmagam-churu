import type { Metadata } from "next";
import { HomeDashboard } from "@/components/home-dashboard";
import { latestBrief } from "@/lib/briefs";
import { ogTitle } from "@/lib/seo";
import { siteUrl } from "@/lib/paths";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const brief = await latestBrief();
  if (!brief) {
    return {
      title: "장마감 츄르",
      description: "거래일 마감 뒤에 오늘의 시황이 올라옵니다.",
      openGraph: { title: "장마감 츄르", siteName: "장마감 츄르", locale: "ko_KR", type: "website" },
    };
  }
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
  };
}

export default async function HomePage() {
  const brief = await latestBrief();
  if (!brief) {
    return (
      <section className="py-16">
        <p className="text-sm text-gold">장마감 츄르</p>
        <h1 className="mt-2 font-serif text-3xl">아직 올라온 마감이 없습니다</h1>
        <p className="mt-3 max-w-md leading-7 text-muted-foreground">
          거래일 오후, 한국 장이 닫힌 뒤에 오늘의 브리프가 여기 놓입니다. 휴장일에는 새 글이 없습니다.
        </p>
      </section>
    );
  }
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: brief.title,
    datePublished: `${brief.date}T16:30:00+09:00`,
    dateModified: brief.data.generatedAt,
    inLanguage: "ko",
    author: { "@type": "Person", name: "Jaden" },
    description: brief.data.excerpt,
    mainEntityOfPage: `${siteUrl()}/brief/${brief.date}`,
    image: [`${siteUrl()}/media/${brief.date}/04_daily_table.png`],
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <HomeDashboard brief={brief} />
    </>
  );
}
