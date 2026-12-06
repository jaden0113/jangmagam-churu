import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BriefEditor } from "@/components/admin/brief-editor";
import { readBrief } from "@/lib/briefs";
import { renderMarkdown } from "@/lib/markdown";
import { naverHtml, naverPlain } from "@/lib/naver";
import { isDate, siteUrl } from "@/lib/paths";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ date: string }>; searchParams: Promise<{ view?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { date } = await params;
  return { title: `${date} 편집`, robots: { index: false, follow: false } };
}

export default async function AdminBriefPage({ params, searchParams }: Props) {
  const { date } = await params;
  const { view } = await searchParams;
  if (!isDate(date)) notFound();
  const brief = await readBrief(date);
  if (!brief) notFound();
  const pageUrl = `${siteUrl()}/brief/${brief.date}`;
  const previewMarkdown = brief.body.replace(/\[\[IMAGE:([a-zA-Z0-9_.-]+)\]\]/g, (_match, file: string) => {
    const image = brief.data.images.find((item) => item.file === file);
    return `\n\n**${image?.caption ?? file}**\n\n`;
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/admin" className="text-sm text-muted-foreground hover:text-foreground">
            목록
          </Link>
          <h1 className="mt-1 font-serif text-3xl">{brief.date}</h1>
        </div>
        <Link href={`/brief/${brief.date}`} className="text-sm text-gold underline-offset-2 hover:underline">
          공개 페이지 열기
        </Link>
      </div>
      <BriefEditor
        key={`${brief.meta.updatedAt ?? "new"}-${brief.data.generatedAt}`}
        date={brief.date}
        title={brief.title}
        body={brief.body}
        generatedTitle={brief.generatedTitle}
        generatedBody={brief.generatedBody}
        edited={Boolean(brief.meta.editedTitle || brief.meta.editedBody)}
        previewHtml={renderMarkdown(previewMarkdown)}
        initialView={view === "naver" || view === "preview" ? view : "edit"}
        naver={{
          hashtags: brief.data.hashtags.map((tag) => `#${tag}`).join(" "),
          plain: naverPlain(brief.body, brief.data, pageUrl),
          html: naverHtml(brief.body, brief.data, pageUrl, false),
          externalHtml: naverHtml(brief.body, brief.data, pageUrl, true),
          images: brief.data.images.map((image) => ({
            file: image.file,
            caption: image.caption,
            url: `/media/${brief.date}/${image.file}`,
          })),
          naverUrl: brief.meta.naverUrl ?? null,
          postedAt: brief.meta.postedAt ?? null,
        }}
      />
    </div>
  );
}
