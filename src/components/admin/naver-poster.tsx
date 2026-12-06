"use client";

import { useState } from "react";
import { useActionState } from "react";
import { toast } from "sonner";
import { clearPostedAction, markPostedAction, type ActionState } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type ImageItem = { file: string; caption: string; url: string };

const initial: ActionState = { ok: false, message: "" };

async function copyPlain(text: string, label: string) {
  await navigator.clipboard.writeText(text);
  toast.success(`${label}을 복사했습니다.`);
}

async function copyRich(html: string, plain: string, label: string) {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
      toast.success(`${label}을 복사했습니다. 네이버 본문에 붙여 넣으세요.`);
      return;
    }
  } catch {
    /* fall through to plain text */
  }
  await navigator.clipboard.writeText(plain);
  toast.success("서식 복사에 실패해 글자만 복사했습니다.");
}

async function copyImage(url: string, caption: string) {
  try {
    const response = await fetch(url);
    const blob = await response.blob();
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || "image/png"]: blob })]);
    toast.success(`${caption} 이미지를 복사했습니다. 에디터에 붙여 넣으세요.`);
  } catch {
    toast.error("이 브라우저에서는 이미지 복사가 막혀 있습니다. ZIP으로 받아 올려 주세요.");
  }
}

export function NaverPoster({
  date,
  title,
  hashtags,
  plain,
  html,
  externalHtml,
  images,
  naverUrl,
  postedAt,
}: {
  date: string;
  title: string;
  hashtags: string;
  plain: string;
  html: string;
  externalHtml: string;
  images: ImageItem[];
  naverUrl: string | null;
  postedAt: string | null;
}) {
  const [state, action, pending] = useActionState(markPostedAction, initial);
  const [clearMessage, setClearMessage] = useState("");

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-border bg-card p-4 text-sm leading-6">
        <p className="font-medium">왜 바로 발행되지 않나요</p>
        <p className="mt-1 text-muted-foreground">
          네이버 블로그 글쓰기 Open API는 2020년 5월 6일에 종료됐고, 글쓰기 앱 스킴도 2022년에 닫혔습니다. 지금 열린 API는 검색(읽기)과 링크 공유뿐이라 본문과 사진을 올리지 못합니다. 로그인 자동화는 약관에 어긋나므로 쓰지 않습니다. 아래 순서대로 복사하면 글쓰기 화면에서 한 번에 붙여 넣을 수 있습니다.
        </p>
      </div>

      <ol className="space-y-4">
        <li className="rounded-2xl border border-border p-4">
          <p className="text-xs text-gold">1</p>
          <h3 className="mt-1 font-medium">제목</h3>
          <p className="mt-2 text-sm leading-6">{title}</p>
          <Button type="button" className="mt-3 h-10" onClick={() => copyPlain(title, "제목")}>
            제목 복사
          </Button>
        </li>

        <li className="rounded-2xl border border-border p-4">
          <p className="text-xs text-gold">2</p>
          <h3 className="mt-1 font-medium">사진 네 장</h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            ZIP을 받아 네이버 글쓰기에서 사진으로 올리세요. 그래야 사진이 네이버에 남고, 애드포스트 글이 이 사이트 주소에 기대지 않습니다. 데스크톱 크롬에서는 각 그림을 클립보드로 복사해 붙여 넣을 수도 있습니다.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" className="h-10" render={<a href={`/api/admin/briefs/${date}/images`} />}>
              이미지 ZIP 받기
            </Button>
          </div>
          <ul className="mt-3 space-y-2">
            {images.map((image, index) => (
              <li key={image.file} className="flex flex-col gap-2 rounded-xl bg-muted/60 p-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm">
                  차트 {index + 1}. {image.caption}
                </span>
                <span className="flex gap-2">
                  <Button type="button" variant="outline" className="h-9" onClick={() => copyImage(image.url, image.caption)}>
                    이미지 복사
                  </Button>
                  <Button type="button" variant="outline" className="h-9" render={<a href={image.url} download={image.file} />}>
                    저장
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </li>

        <li className="rounded-2xl border border-border p-4">
          <p className="text-xs text-gold">3</p>
          <h3 className="mt-1 font-medium">본문</h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            권장 복사는 사진 자리에 “▼ 차트” 줄을 넣습니다. 올린 사진을 그 줄 아래에 두면 됩니다. 해시태그와 원문 링크도 본문 끝에 들어 있습니다.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" className="h-10" onClick={() => copyRich(html, plain, "본문")}>
              본문 복사
            </Button>
            <Button type="button" variant="outline" className="h-10" onClick={() => copyPlain(hashtags, "해시태그")}>
              해시태그만 복사
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10"
              onClick={() => copyRich(externalHtml, plain, "외부 이미지 포함 본문")}
            >
              외부 이미지 포함 본문
            </Button>
          </div>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            외부 이미지 포함 본문은 이 사이트 주소의 그림을 가리킵니다. 스마트에디터가 그 주소를 지우는 경우가 많아, 애드포스트용으로는 ZIP 업로드가 안전합니다.
          </p>
          <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap rounded-xl bg-muted/70 p-3 text-xs leading-5">{plain}</pre>
        </li>

        <li className="rounded-2xl border border-border p-4">
          <p className="text-xs text-gold">4</p>
          <h3 className="mt-1 font-medium">네이버 글쓰기 열기</h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            로그인된 브라우저에서 글쓰기 화면이 열립니다. 제목, 사진, 본문을 붙여 넣고 발행 버튼은 직접 누르세요.
          </p>
          <Button type="button" className="mt-3 h-10" render={<a href="https://blog.naver.com/GoBlogWrite.naver" target="_blank" rel="noreferrer" />}>
            네이버 글쓰기 열기
          </Button>
        </li>
      </ol>

      <form action={action} className="rounded-2xl border border-border bg-card p-4">
        <h3 className="font-medium">발행한 뒤 주소 저장</h3>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          글이 올라가면 주소를 붙여 넣으세요. 목록에서 게시됨으로 표시됩니다.
        </p>
        <input type="hidden" name="date" value={date} />
        <div className="mt-3 space-y-2">
          <Label htmlFor="naver-url">네이버 글 주소</Label>
          <Input
            id="naver-url"
            name="url"
            type="url"
            required
            placeholder="https://blog.naver.com/아이디/글번호"
            defaultValue={naverUrl ?? ""}
            className="h-11 text-base"
          />
        </div>
        <Button type="submit" disabled={pending} className="mt-3 h-10">
          {pending ? "저장하는 중…" : "게시 완료로 표시"}
        </Button>
        {state.message ? <p className={`mt-3 text-sm ${state.ok ? "" : "text-destructive"}`}>{state.message}</p> : null}
        {postedAt ? <p className="mt-2 text-xs text-muted-foreground">마지막 표시: {postedAt}</p> : null}
        {naverUrl ? (
          <p className="mt-2 text-sm">
            <a className="text-gold underline-offset-2 hover:underline" href={naverUrl} target="_blank" rel="noreferrer">
              저장된 글 열기
            </a>
          </p>
        ) : null}
      </form>
      {naverUrl ? (
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            const result = await clearPostedAction(date);
            setClearMessage(result.message);
            if (result.ok) toast.success(result.message);
          }}
        >
          게시 표시 지우기
        </Button>
      ) : null}
      {clearMessage ? <p className="text-sm text-muted-foreground">{clearMessage}</p> : null}
    </div>
  );
}
