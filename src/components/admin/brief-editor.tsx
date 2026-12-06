"use client";

import { useActionState, useState } from "react";
import { regenerateAction, resetBriefTextAction, saveBriefAction, type ActionState } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NaverPoster } from "./naver-poster";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const initial: ActionState = { ok: false, message: "" };

export function BriefEditor({
  date,
  title,
  body,
  generatedTitle,
  generatedBody,
  edited,
  previewHtml,
  naver,
  initialView,
}: {
  date: string;
  title: string;
  body: string;
  generatedTitle: string;
  generatedBody: string;
  edited: boolean;
  previewHtml: string;
  initialView: string;
  naver: {
    hashtags: string;
    plain: string;
    html: string;
    externalHtml: string;
    images: { file: string; caption: string; url: string }[];
    naverUrl: string | null;
    postedAt: string | null;
  };
}) {
  const [saveState, saveAction, saving] = useActionState(saveBriefAction, initial);
  const [regenState, regenAction, regenerating] = useActionState(regenerateAction, initial);
  const [draftTitle, setDraftTitle] = useState(title);
  const [draftBody, setDraftBody] = useState(body);
  const [resetMessage, setResetMessage] = useState("");

  return (
    <Tabs defaultValue={initialView === "naver" || initialView === "preview" ? initialView : "edit"}>
      <TabsList className="h-auto w-full flex-wrap">
        <TabsTrigger value="edit" className="h-9 flex-1">편집</TabsTrigger>
        <TabsTrigger value="preview" className="h-9 flex-1">미리보기</TabsTrigger>
        <TabsTrigger value="naver" className="h-9 flex-1">네이버 포스팅</TabsTrigger>
      </TabsList>

      <TabsContent value="edit" className="mt-4 space-y-4">
        {edited ? (
          <p className="rounded-xl border border-border bg-card px-3 py-2 text-sm leading-6">
            직접 고친 제목·본문이 공개 페이지와 네이버 복사에 쓰입니다. 차트를 다시 만들어도 이 글은 유지됩니다.
          </p>
        ) : null}
        <form action={saveAction} className="space-y-3">
          <input type="hidden" name="date" value={date} />
          <div className="space-y-1">
            <Label htmlFor="title">제목</Label>
            <Input id="title" name="title" value={draftTitle} onChange={(event) => setDraftTitle(event.target.value)} className="h-11 text-base" required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="body">본문</Label>
            <Textarea
              id="body"
              name="body"
              value={draftBody}
              onChange={(event) => setDraftBody(event.target.value)}
              className="min-h-[420px] font-mono text-sm leading-6"
              required
            />
            <p className="text-xs leading-5 text-muted-foreground">
              차트 자리는 [[IMAGE:01_kospi_kosdaq.png]] 같은 한 줄로 남기세요. 공개 페이지가 그 자리에 차트를 넣습니다.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={saving} className="h-10">
              {saving ? "저장하는 중…" : "제목·본문 저장"}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10"
              onClick={async () => {
                setDraftTitle(generatedTitle);
                setDraftBody(generatedBody);
                const result = await resetBriefTextAction(date);
                setResetMessage(result.message);
              }}
            >
              생성본으로 되돌리기
            </Button>
          </div>
          {saveState.message ? <p className={`text-sm ${saveState.ok ? "" : "text-destructive"}`}>{saveState.message}</p> : null}
          {resetMessage ? <p className="text-sm text-muted-foreground">{resetMessage}</p> : null}
        </form>

        <form action={regenAction} className="rounded-2xl border border-border p-4">
          <input type="hidden" name="date" value={date} />
          <h3 className="font-medium">이 날짜 시세 다시 받기</h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">차트와 생성본을 최신 시세로 덮어씁니다. 위에서 저장한 수정본은 남습니다.</p>
          <Button type="submit" variant="secondary" disabled={regenerating} className="mt-3 h-10">
            {regenerating ? "시세를 받는 중…" : "다시 생성"}
          </Button>
          {regenState.message ? (
            <p className={`mt-3 whitespace-pre-wrap text-sm leading-6 ${regenState.ok ? "" : "text-destructive"}`}>{regenState.message}</p>
          ) : null}
        </form>
      </TabsContent>

      <TabsContent value="preview" className="mt-4">
        <h2 className="font-serif text-3xl leading-snug">{draftTitle}</h2>
        <div className="brief-prose mt-4" dangerouslySetInnerHTML={{ __html: previewHtml }} />
        <p className="mt-4 text-xs text-muted-foreground">미리보기는 마지막으로 저장된 본문입니다. 방금 친 글은 저장 뒤에 반영됩니다.</p>
      </TabsContent>

      <TabsContent value="naver" className="mt-4">
        <NaverPoster
          date={date}
          title={title}
          hashtags={naver.hashtags}
          plain={naver.plain}
          html={naver.html}
          externalHtml={naver.externalHtml}
          images={naver.images}
          naverUrl={naver.naverUrl}
          postedAt={naver.postedAt}
        />
      </TabsContent>
    </Tabs>
  );
}
